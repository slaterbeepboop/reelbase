/**
 * Every piece of app state lives in SQLite behind `/api/state`, not in this browser: the
 * catalogue, the Jellyfin session, the language, and the offline opt-out.
 *
 * Two reasons. A tracked title with no file exists nowhere else, so it has to survive a
 * cleared cache and reach every device. And the session must outlive the same clearing,
 * or every device has to sign in again.
 *
 * The catalogue is written whole because it is small and the reader owns all of it; the
 * rest goes as a patch, so switching language never rewrites the title table.
 */
import type { Session } from './types'

export type TrackEntry = {
  key: string
  name: string
  type: 'Movie' | 'Series'
  year?: number
  imageUrl?: string
  genres?: string[]
  localId?: string
  anime?: boolean
  addedAt: number
  watched?: boolean
  /** Episode ticks keyed "season:episode". Missing means this store never set one. */
  episodes?: Record<string, boolean>
  providerIds?: Record<string, string>
  overview?: string
}

export type Chatty = {
  lang: 'en' | 'id'
  ignoreConfig: boolean
  deviceId: string
  session: Session | null
}

export type Persisted = Chatty & {
  catalog: TrackEntry[]
  /** Titles removed by hand, so a library load does not silently add them back. */
  removed: string[]
}

export const epKey = (season: number, episode: number) => `${season}:${episode}`

const clean = (entries: TrackEntry[]) =>
  entries.filter((entry) => entry?.key && entry?.name && entry?.type)

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(path, { cache: 'no-store', ...init })
  if (!res.ok) throw new Error(`${path} ${res.status}`)
  return (await res.json()) as T
}

/** Browser keys an earlier version wrote. Nothing reads them now, so they go. */
const DEAD_KEYS = ['reelbase.session', 'reelbase.device', 'reelbase.lang']

/** One read for the whole app. */
export async function loadState(): Promise<Persisted> {
  const state = await request<Persisted>('/api/state')
  state.catalog = clean(state.catalog ?? [])
  state.removed = state.removed ?? []
  for (const key of DEAD_KEYS) localStorage.removeItem(key)
  if (state.catalog.length > 0) {
    localStorage.removeItem(LEGACY_TRACK_KEY)
    return state
  }
  // A catalogue tracked before this server existed lives in this browser still.
  const legacy = readLegacyTrack()
  if (legacy.length > 0) {
    state.catalog = legacy
    await saveCatalog(legacy)
  }
  return state
}

export async function saveState(patch: Partial<Chatty>): Promise<void> {
  await request<Persisted>('/api/state', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

export async function saveRemoved(keys: string[]): Promise<void> {
  await request<{ ok: boolean }>('/api/removed', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(keys),
  })
}

export async function saveCatalog(entries: TrackEntry[]): Promise<void> {
  await request<{ ok: boolean }>('/api/catalog', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(clean(entries)),
  })
  localStorage.removeItem(LEGACY_TRACK_KEY)
}

/** Only read once, to carry a pre-server catalogue over. */
const LEGACY_TRACK_KEY = 'reelbase.track'

function readLegacyTrack(): TrackEntry[] {
  try {
    const raw = localStorage.getItem(LEGACY_TRACK_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const entries: TrackEntry[] = []
    for (const value of parsed) {
      if (!value?.key || !value?.name || !value?.type) continue
      if (seen.has(value.key)) continue
      seen.add(value.key)
      // Older entries carried a three-state ladder; only "done" meant watched.
      const { status, ...rest } = value as TrackEntry & { status?: string }
      entries.push({ ...rest, watched: rest.watched ?? status === 'done' })
    }
    return entries
  } catch {
    return []
  }
}
