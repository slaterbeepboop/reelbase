/**
 * The only server Reelbase runs. It serves the built app, forwards the two API paths the
 * browser calls, and keeps every piece of app state in SQLite: the catalogue, the
 * Jellyfin session, the language, and the offline opt-out.
 *
 * Why a server at all: the catalogue is the one thing Jellyfin cannot hold. Titles the
 * reader tracks without a file exist nowhere else, and a browser's localStorage loses
 * them on a cleared profile and never shares them with a phone.
 *
 * Node's own `node:sqlite` keeps this dependency-free; no ORM, no migration tool.
 */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const ROOT = resolve(import.meta.dirname, '..')
const DIST = join(ROOT, 'dist')
// The repo's own data/ belongs to the Jellyfin container, so the catalogue goes where a
// database belongs on a Linux box: XDG data, overridable for tests and backups.
const DATA_DIR =
  process.env.REELBASE_DATA ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), 'reelbase')
const DB_PATH = process.env.REELBASE_DB ?? join(DATA_DIR, 'reelbase.db')
const PORT = Number(process.env.PORT ?? 5200)
const HOST = process.env.HOST ?? '127.0.0.1'
const JELLYFIN = (process.env.JELLYFIN_URL ?? 'http://localhost:8096').replace(/\/+$/, '')
const TMDB = 'https://api.themoviedb.org/3'

mkdirSync(DATA_DIR, { recursive: true })
const db = new DatabaseSync(DB_PATH)
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS titles (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    year INTEGER,
    image_url TEXT,
    genres TEXT,
    local_id TEXT,
    anime INTEGER NOT NULL DEFAULT 0,
    added_at INTEGER NOT NULL,
    watched INTEGER NOT NULL DEFAULT 0,
    provider_ids TEXT,
    overview TEXT
  );
  CREATE TABLE IF NOT EXISTS app_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    session TEXT,
    lang TEXT NOT NULL DEFAULT 'en',
    ignore_config INTEGER NOT NULL DEFAULT 0,
    device_id TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS removed_titles (
    key TEXT PRIMARY KEY
  );
  CREATE TABLE IF NOT EXISTS episode_ticks (
    title_key TEXT NOT NULL REFERENCES titles(key) ON DELETE CASCADE,
    season INTEGER NOT NULL,
    episode INTEGER NOT NULL,
    watched INTEGER NOT NULL,
    PRIMARY KEY (title_key, season, episode)
  );
`)

/** One row, created on first boot with a device id Jellyfin will keep recognising. */
function ensureState() {
  const row = db.prepare('SELECT * FROM app_state WHERE id = 1').get()
  if (row) return row
  db.prepare('INSERT INTO app_state (id, session, lang, ignore_config, device_id) VALUES (1, NULL, ?, 0, ?)').run(
    'en',
    crypto.randomUUID(),
  )
  return db.prepare('SELECT * FROM app_state WHERE id = 1').get()
}

function readState() {
  const row = ensureState()
  return {
    session: parse(row.session, null),
    lang: row.lang,
    ignoreConfig: Boolean(row.ignore_config),
    deviceId: row.device_id,
    // Titles the reader removed by hand. The library is the default, so removing a title
    // that is on disk needs a tombstone or the next library load would bring it back.
    removed: db.prepare('SELECT key FROM removed_titles').all().map((entry) => entry.key),
    catalog: readCatalog(),
  }
}

/** A patch, not a whole state: changing the language must not rewrite the title table. */
function writeState(patch) {
  const row = ensureState()
  const next = {
    session: 'session' in patch ? JSON.stringify(patch.session ?? null) : row.session,
    lang: patch.lang ?? row.lang,
    ignoreConfig: 'ignoreConfig' in patch ? (patch.ignoreConfig ? 1 : 0) : row.ignore_config,
  }
  db.prepare('UPDATE app_state SET session = ?, lang = ?, ignore_config = ? WHERE id = 1').run(
    next.session,
    next.lang,
    next.ignoreConfig,
  )
}

const parse = (value, fallback) => {
  if (!value) return fallback
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}

function readCatalog() {
  const rows = db.prepare('SELECT * FROM titles ORDER BY added_at ASC').all()
  const ticks = db.prepare('SELECT * FROM episode_ticks').all()
  const byTitle = new Map()
  for (const tick of ticks) {
    const bucket = byTitle.get(tick.title_key) ?? {}
    bucket[`${tick.season}:${tick.episode}`] = Boolean(tick.watched)
    byTitle.set(tick.title_key, bucket)
  }
  return rows.map((row) => ({
    key: row.key,
    name: row.name,
    type: row.type,
    year: row.year ?? undefined,
    imageUrl: row.image_url ?? undefined,
    genres: parse(row.genres, undefined),
    localId: row.local_id ?? undefined,
    anime: Boolean(row.anime),
    addedAt: row.added_at,
    watched: Boolean(row.watched),
    providerIds: parse(row.provider_ids, undefined),
    overview: row.overview ?? undefined,
    episodes: byTitle.get(row.key),
  }))
}

/** The whole catalogue replaces the old one: one reader, one list, no merge rules. */
function writeCatalog(entries) {
  const insertTitle = db.prepare(`
    INSERT INTO titles (key, name, type, year, image_url, genres, local_id, anime, added_at, watched, provider_ids, overview)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertTick = db.prepare(
    'INSERT INTO episode_ticks (title_key, season, episode, watched) VALUES (?, ?, ?, ?)',
  )
  db.exec('BEGIN')
  try {
    db.exec('DELETE FROM episode_ticks')
    db.exec('DELETE FROM titles')
    for (const entry of entries) {
      if (!entry?.key || !entry?.name || !entry?.type) continue
      insertTitle.run(
        entry.key,
        entry.name,
        entry.type,
        entry.year ?? null,
        entry.imageUrl ?? null,
        entry.genres ? JSON.stringify(entry.genres) : null,
        entry.localId ?? null,
        entry.anime ? 1 : 0,
        entry.addedAt ?? Date.now(),
        entry.watched ? 1 : 0,
        entry.providerIds ? JSON.stringify(entry.providerIds) : null,
        entry.overview ?? null,
      )
      for (const [slot, watched] of Object.entries(entry.episodes ?? {})) {
        const [season, episode] = slot.split(':').map(Number)
        if (!Number.isFinite(season) || !Number.isFinite(episode)) continue
        insertTick.run(entry.key, season, episode, watched ? 1 : 0)
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

const readBody = async (req) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

/** The browser is often on another machine, so the API paths go through this origin. */
async function proxy(req, res, prefix, target) {
  const url = `${target}${req.url.slice(prefix.length)}`
  const headers = { ...req.headers }
  const host = new URL(target).host
  // Node sends the origin host and its own connection handling; the upstream needs neither.
  delete headers.host
  delete headers.connection
  headers.host = host
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req)
  const upstream = await fetch(url, { method: req.method, headers, body })
  const out = {}
  upstream.headers.forEach((value, name) => {
    if (name === 'content-encoding' || name === 'transfer-encoding' || name === 'content-length') return
    out[name] = value
  })
  res.writeHead(upstream.status, out)
  res.end(Buffer.from(await upstream.arrayBuffer()))
}

async function serveStatic(req, res) {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = join(DIST, path === '/' ? 'index.html' : path)
  if (!file.startsWith(DIST)) return json(res, 403, { error: 'forbidden' })
  try {
    const info = await stat(file)
    if (info.isDirectory()) throw new Error('directory')
    const body = await readFile(file)
    const hashed = path.startsWith('/assets/')
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      // Vite fingerprints everything under /assets, so only the shell must stay fresh.
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    res.end(body)
  } catch {
    // Hash routing means every deep link must still land on the shell.
    const shell = await readFile(join(DIST, 'index.html'))
    res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-cache' })
    res.end(shell)
  }
}

const server = createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/jellyfin/')) return await proxy(req, res, '/jellyfin', JELLYFIN)
    if (req.url.startsWith('/tmdb/')) return await proxy(req, res, '/tmdb', TMDB)

    // No auth on purpose: one reader, one machine, reached through Tailscale or localhost.
    // Anyone who can hit this port can read the Jellyfin token and rewrite the catalogue.
    if (req.url.startsWith('/api/state')) {
      if (req.method === 'GET') return json(res, 200, readState())
      if (req.method === 'PUT') {
        writeState(JSON.parse((await readBody(req)).toString('utf8') || '{}'))
        return json(res, 200, readState())
      }
      return json(res, 405, { error: 'method not allowed' })
    }

    if (req.url.startsWith('/api/removed')) {
      if (req.method === 'PUT') {
        const keys = JSON.parse((await readBody(req)).toString('utf8') || '[]')
        if (!Array.isArray(keys)) return json(res, 400, { error: 'array expected' })
        db.exec('BEGIN')
        db.exec('DELETE FROM removed_titles')
        const insert = db.prepare('INSERT OR IGNORE INTO removed_titles (key) VALUES (?)')
        for (const key of keys) if (typeof key === 'string' && key) insert.run(key)
        db.exec('COMMIT')
        return json(res, 200, { ok: true, count: keys.length })
      }
      return json(res, 405, { error: 'method not allowed' })
    }

    if (req.url.startsWith('/api/catalog')) {
      if (req.method === 'GET') return json(res, 200, readCatalog())
      if (req.method === 'PUT') {
        const entries = JSON.parse((await readBody(req)).toString('utf8') || '[]')
        if (!Array.isArray(entries)) return json(res, 400, { error: 'array expected' })
        writeCatalog(entries)
        return json(res, 200, { ok: true, count: entries.length })
      }
      return json(res, 405, { error: 'method not allowed' })
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 404, { error: 'not found' })
    await serveStatic(req, res)
  } catch (error) {
    json(res, 502, { error: error.message })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`reelbase on http://${HOST}:${PORT}, catalogue at ${DB_PATH}`)
})
