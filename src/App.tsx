import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogEntry, Item, Session } from './types'
import {
  connectWithKey,
  fetchEpisodes,
  fetchLibrary,
  login,
  playUrl,
  setDeviceId,
  setPlayed,
} from './jellyfin'
import { fetchTrailer, searchCatalog } from './catalog'
import { episodeCount as episodeCountText, getLang, seedLang, setLang, t, useLang, type Lang } from './lang'
import { fetchSeasonCount, fetchSeasonMeta, fetchTitleMeta, type EpisodeMeta, type TitleMeta } from './meta'
import { IconAvailable, IconMissing, IconPlay, IconTracked, IconUntracked } from './icons'
import {
  CardGrid,
  EmptyState,
  Poster,
  WatchedTick,
  epCode,
  entryFromCard,
  entryToCard,
  episodeCount,
  episodeWatched,
  isAnime,
  itemToCard,
  progressOf,
  runtime,
  trackToCard,
  type CardData,
} from './components'
import { epKey, loadState, saveCatalog, saveRemoved, saveState, type TrackEntry } from './store'
import { loadServerConfig } from './config'
import { normalizeName } from './identity'

type Kind = 'film' | 'tv' | 'anime'

type Route =
  | { view: 'discovery' }
  | { view: 'search'; kind: Kind | null; q: string }
  | { view: 'kind'; kind: Kind }
  | { view: 'title'; id: string }
  | { view: 'catalog'; key: string; name: string }
  | { view: 'connect' }

/**
 * Outside metadata for one title, re-read on every language change. The source returns
 * different text per language, and the module cache is keyed by it, so a switch costs
 * one request per visible title and nothing after that.
 */
function useTitleMeta(item: Item | undefined, session: Session): TitleMeta | undefined {
  const [meta, setMeta] = useState<TitleMeta | undefined>(undefined)
  const lang = getLang()
  const id = item?.Id ?? ''
  const anime = item ? isAnime(item) : false
  const type = item?.Type === 'Movie' ? 'Movie' : 'Series'
  const name = item?.Name ?? ''
  const year = item?.ProductionYear

  useEffect(() => {
    if (!item) {
      setMeta(undefined)
      return
    }
    let cancelled = false
    void fetchTitleMeta(session, item.ProviderIds, { anime, type, name, year, lang }).then((found) => {
      if (!cancelled) setMeta(found)
    })
    return () => {
      cancelled = true
    }
    // Keyed on the id: a library refresh rebuilds the object without changing it.
  }, [id, lang, session])

  return meta
}

/** Episode text from TMDb, by episode number, in the chosen language. */
function useSeasonMeta(
  session: Session,
  providerIds: Record<string, string> | undefined,
  season: number,
  enabled: boolean,
): Map<number, EpisodeMeta> | undefined {
  const [meta, setMeta] = useState<Map<number, EpisodeMeta> | undefined>(undefined)
  const lang = getLang()
  const tmdbId = providerIds?.Tmdb

  useEffect(() => {
    if (!enabled || !tmdbId) {
      setMeta(undefined)
      return
    }
    let cancelled = false
    void fetchSeasonMeta(session, tmdbId, season, lang).then((found) => {
      if (!cancelled) setMeta(found)
    })
    return () => {
      cancelled = true
    }
  }, [tmdbId, season, lang, session, enabled])

  return meta
}

/** Seasons TMDb knows, so a tracked-only series still gets a list to tick. */
function useSeasonCount(
  session: Session,
  providerIds: Record<string, string> | undefined,
  enabled: boolean,
): number | undefined {
  const [count, setCount] = useState<number | undefined>(undefined)
  const lang = getLang()
  const tmdbId = providerIds?.Tmdb

  useEffect(() => {
    if (!enabled || !tmdbId) {
      setCount(undefined)
      return
    }
    let cancelled = false
    void fetchSeasonCount(session, providerIds, lang).then((found) => {
      if (!cancelled) setCount(found)
    })
    return () => {
      cancelled = true
    }
  }, [tmdbId, lang, session, enabled])

  return count
}

const parseHash = (): Route => {
  const raw = location.hash.replace(/^#\/?/, '')
  const [path, qs] = raw.split('?')
  const params = new URLSearchParams(qs ?? '')
  // A search lives inside its section: #/anime/cari only ever answers with anime.
  const [head, tail] = path.split('/')
  if (head === 'film' || head === 'tv' || head === 'anime') {
    if (tail === 'cari') return { view: 'search', kind: head, q: params.get('q') ?? '' }
    return { view: 'kind', kind: head }
  }
  if (path === 'cari') return { view: 'search', kind: null, q: params.get('q') ?? '' }
  if (path.startsWith('judul/')) return { view: 'title', id: decodeURIComponent(path.slice(6)) }
  if (path.startsWith('katalog/'))
    return { view: 'catalog', key: decodeURIComponent(path.slice(8)), name: params.get('n') ?? '' }
  if (path === 'hubungkan') return { view: 'connect' }
  // A search link written before the Discovery page existed still lands on its results.
  return path === '' && params.get('q')
    ? { view: 'search', kind: null, q: params.get('q') ?? '' }
    : { view: 'discovery' }
}

const go = (hash: string) => {
  location.hash = hash
}

/** "Open search" buttons land on the header field itself, not on another page. */
const focusSearch = () => document.getElementById('search')?.focus()

export default function App() {
  const [session, setSession] = useState<Session>({ kind: 'offline' })
  const [ignoreConfig, setIgnoreConfig] = useState(false)
  const [items, setItems] = useState<Item[]>([])
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState('')
  const [configError, setConfigError] = useState('')
  const [configPublicUrl, setConfigPublicUrl] = useState('')
  const [booting, setBooting] = useState(true)
  const [route, setRoute] = useState<Route>(parseHash)
  const [track, setTrack] = useState<TrackEntry[]>([])
  const [catalogReady, setCatalogReady] = useState(false)
  const [removed, setRemoved] = useState<string[]>([])
  const savedCatalog = useRef('')
  const savedRemoved = useRef('')
  const lang = useLang()

  /**
   * One request brings the whole app back: session, language, opt-out, catalogue, and the
   * device id Jellyfin knows this install by. Nothing is read from this browser.
   */
  useEffect(() => {
    let cancelled = false
    void loadState()
      .then((state) => {
        if (cancelled) return
        seedLang(state.lang)
        setDeviceId(state.deviceId)
        setIgnoreConfig(state.ignoreConfig)
        setTrack(state.catalog)
        savedCatalog.current = JSON.stringify(state.catalog)
        setRemoved(state.removed)
        savedRemoved.current = JSON.stringify(state.removed)
        setCatalogReady(true)
        if (state.session?.kind === 'jellyfin' && state.session.token) {
          const saved = state.session
          setSession({ ...saved, publicUrl: saved.publicUrl || saved.base })
          setConfigPublicUrl(saved.publicUrl || saved.base)
        }
      })
      .catch(() => {
        // A dead state endpoint must not take the library down with it.
        if (!cancelled) {
          setCatalogReady(true)
          setBooting(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  // A saved session may predate the TMDb key, so the title pages can still reach trailers.
  useEffect(() => {
    if (session.kind !== 'jellyfin' || session.tmdbApiKey || ignoreConfig) return
    let cancelled = false
    void loadServerConfig().then((config) => {
      if (cancelled || !config?.tmdbApiKey) return
      setSession((prev) => (prev.kind === 'jellyfin' ? { ...prev, tmdbApiKey: config.tmdbApiKey } : prev))
    })
    return () => {
      cancelled = true
    }
  }, [session, ignoreConfig])

  // The install script leaves credentials behind so nobody has to type a password here.
  useEffect(() => {
    if (!catalogReady) return
    if (session.kind === 'jellyfin' || ignoreConfig) {
      setBooting(false)
      return
    }
    let cancelled = false
    void loadServerConfig().then(async (config) => {
      if (!config || cancelled) {
        if (!cancelled) setBooting(false)
        return
      }
      if (config.publicUrl) setConfigPublicUrl(config.publicUrl)
      try {
        const next = await login(
          config.baseUrl,
          config.username,
          config.password,
          config.publicUrl,
          config.tmdbApiKey,
        )
        if (cancelled) return
        setIgnoreConfig(false)
        setSession(next)
      } catch (err) {
        if (cancelled) return
        setConfigError(
          `Server di ${config.publicUrl ?? config.baseUrl} tidak bisa dipakai otomatis (${(err as Error).message}). Cek apakah Jellyfin hidup, atau hubungkan manual.`,
        )
      } finally {
        if (!cancelled) setBooting(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [session, ignoreConfig, catalogReady])

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash())
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  /** Each of these is written back only when it actually changed. */
  /**
   * The catalogue is the only thing the reader cannot rebuild from Jellyfin, so every
   * change to it goes back to SQLite. The ref skips the write that a plain visit would
   * otherwise make.
   */
  useEffect(() => {
    if (!catalogReady) return
    const payload = JSON.stringify(track)
    if (payload === savedCatalog.current) return
    savedCatalog.current = payload
    void saveCatalog(track).catch(() => undefined)
  }, [track, catalogReady])

  useEffect(() => {
    if (!catalogReady) return
    const payload = JSON.stringify(removed)
    if (payload === savedRemoved.current) return
    savedRemoved.current = payload
    void saveRemoved(removed).catch(() => undefined)
  }, [removed, catalogReady])

  const savedSession = useRef('')
  useEffect(() => {
    if (!catalogReady) return
    const payload = JSON.stringify(session)
    if (payload === savedSession.current) return
    savedSession.current = payload
    void saveState({ session: session.kind === 'jellyfin' ? session : null }).catch(() => undefined)
  }, [session, catalogReady])

  const savedLang = useRef<Lang>(lang)
  useEffect(() => {
    if (!catalogReady || lang === savedLang.current) return
    savedLang.current = lang
    void saveState({ lang }).catch(() => undefined)
  }, [lang, catalogReady])

  const savedIgnore = useRef(false)
  useEffect(() => {
    if (!catalogReady || ignoreConfig === savedIgnore.current) return
    savedIgnore.current = ignoreConfig
    void saveState({ ignoreConfig }).catch(() => undefined)
  }, [ignoreConfig, catalogReady])

  useEffect(() => {
    let cancelled = false
    if (session.kind === 'offline') {
      setItems([])
      setLoad('ready')
      return
    }
    setLoad('loading')
    setError('')
    fetchLibrary(session)
      .then((library) => {
        if (cancelled) return
        setItems(library)
        setLoad('ready')
      })
      .catch((err: Error) => {
        if (cancelled) return
        setError(err.message)
        setLoad('error')
      })
    return () => {
      cancelled = true
    }
  }, [session])

  /**
   * Every library title is tracked. That is the assumption the catalogue rests on:
   * Reelbase can hold more than Jellyfin, never less, so a title is here either because
   * a file exists or because the reader marked it by hand.
   */
  useEffect(() => {
    if (!catalogReady || load !== 'ready' || items.length === 0) return
    setTrack((prev) => {
      const keys = new Set(prev.map((entry) => entry.key))
      const loose = new Set(prev.map((entry) => `${normalizeName(entry.name)}|${entry.year ?? ''}`))
      const added: TrackEntry[] = []
      for (const item of items) {
        const card = itemToCard(item)
        if (keys.has(card.key) || loose.has(`${normalizeName(card.name)}|${card.year ?? ''}`)) continue
        if (removed.includes(card.key)) continue
        added.push(entryFromCard(card, item.UserData?.Played === true))
      }
      if (added.length === 0) return prev
      return [...prev, ...added]
    })
  }, [items, load, catalogReady, removed])

  const persistTrack = useCallback((build: (prev: TrackEntry[]) => TrackEntry[]) => {
    setTrack(build)
  }, [])

  /** Exact key first, then name and year: an entry saved before keys were unified still resolves. */
  const entryOf = useCallback(
    (key: string, name?: string, year?: number): TrackEntry | undefined =>
      track.find((entry) => entry.key === key) ??
      (name
        ? track.find(
            (entry) => normalizeName(entry.name) === normalizeName(name) && entry.year === year,
          )
        : undefined),
    [track],
  )

  const entryForCard = useCallback(
    (card: CardData) => entryOf(card.key, card.name, card.year),
    [entryOf],
  )

  /** Writes one entry in place, or adds it when the card is not in the catalogue yet. */
  const patchCard = useCallback(
    (card: CardData, patch: (entry: TrackEntry) => TrackEntry) => {
      persistTrack((prev) => {
        const index = prev.findIndex(
          (entry) =>
            entry.key === card.key ||
            (normalizeName(entry.name) === normalizeName(card.name) && entry.year === card.year),
        )
        if (index === -1) return [patch(entryFromCard(card)), ...prev]
        return prev.map((entry, position) => (position === index ? patch(entry) : entry))
      })
    },
    [persistTrack],
  )

  const toggleTrack = useCallback(
    (card: CardData) => {
      const existing = entryForCard(card)
      if (existing) {
        persistTrack((prev) => prev.filter((entry) => entry !== existing))
        setRemoved((prev) => (prev.includes(existing.key) ? prev : [...prev, existing.key]))
        return
      }
      setRemoved((prev) => prev.filter((key) => key !== card.key))
      persistTrack((prev) => [entryFromCard(card), ...prev])
    },
    [entryForCard, persistTrack],
  )

  /**
   * The store answers, the server gets a copy. A title with no file has nowhere else to
   * keep the fact that the reader has seen it.
   */
  const setWatched = useCallback(
    (card: CardData, next: boolean) => {
      patchCard(card, (entry) => ({
        ...entry,
        key: card.key,
        watched: next,
        localId: card.localId ?? entry.localId,
        providerIds: card.providerIds ?? entry.providerIds,
      }))
      if (session.kind === 'jellyfin' && card.item) {
        void setPlayed(session, card.item.Id, next).catch(() => undefined)
      }
    },
    [patchCard, session],
  )

  const setEpisodeWatched = useCallback(
    (card: CardData, season: number, episode: number, next: boolean, episodeId?: string) => {
      patchCard(card, (entry) => ({
        ...entry,
        episodes: { ...entry.episodes, [epKey(season, episode)]: next },
      }))
      if (session.kind === 'jellyfin' && episodeId) {
        void setPlayed(session, episodeId, next).catch(() => undefined)
      }
    },
    [patchCard, session],
  )

  const openCard = useCallback((card: CardData) => {
    go(card.localId ? `#/judul/${card.localId}` : `#/katalog/${card.key}?n=${encodeURIComponent(card.name)}`)
  }, [])

  const byId = useMemo(() => new Map(items.map((item) => [item.Id, item])), [items])
  const busy = booting || load === 'loading'

  /** The section a detail page belongs to, so the nav stays honest there too. */
  const kindOfItem = (item?: Item) =>
    item ? (isAnime(item) ? 'anime' : item.Type === 'Movie' ? 'film' : 'tv') : undefined
  const detailKind =
    route.view === 'title'
      ? kindOfItem(byId.get(route.id))
      : route.view === 'catalog'
        ? (() => {
            const found = entryOf(route.key, route.name)
            return found ? (found.anime ? 'anime' : found.type === 'Movie' ? 'film' : 'tv') : undefined
          })()
        : undefined
  const activeNav =
    route.view === 'kind'
      ? route.kind
      : route.view === 'search'
        ? (route.kind ?? 'discovery')
        : (detailKind ?? 'discovery')
  /** The section the header search belongs to, if any. */
  const scope = route.view === 'kind' ? route.kind : route.view === 'search' ? route.kind : null

  return (
    <>
      <Header
        session={session}
        active={activeNav}
        initialQuery={route.view === 'search' ? route.q : ''}
        onSubmitSearch={(q) => {
          const home = scope ? `#/${scope}` : '#/'
          go(q ? `${home}/cari?q=${encodeURIComponent(q)}`.replace('//', '/') : home)
        }}
      />

      <main className="page" id="main">
        {configError && (
          <div className="notice">
            <strong>{t('common.notice')}</strong>
            <p>{configError}</p>
            <a className="link-more" href="#/hubungkan">
              {t('state.serverDown.configure')}
            </a>
          </div>
        )}

        {!booting && load === 'error' && (
          <EmptyState
            title={t('state.serverDown.title')}
            body={t('state.serverDown.body', {
              server: session.kind === 'jellyfin' ? session.publicUrl : t('state.serverDown.server'),
              error,
            })}
            action={
              <div className="actions">
                <button type="button" className="btn btn-primary" onClick={() => setSession({ ...session })}>
                  {t('common.retry')}
                </button>
                <a className="btn" href="#/hubungkan">
                  {t('state.serverDown.configure')}
                </a>
              </div>
            }
          />
        )}

        {load !== 'error' && route.view === 'discovery' && <Discovery />}

        {!busy && load === 'ready' && route.view === 'search' && (
          <SearchResults
            session={session}
            library={items}
            kind={route.kind}
            query={route.q}
            entryOf={entryOf}
            onTrack={toggleTrack}
            onOpen={openCard}
          />
        )}

        {!busy && load === 'ready' && route.view === 'kind' && (
          <KindPage
            kind={route.kind}
            track={track}
            library={items}
            session={session}
            entryOf={entryOf}
            onWatched={setWatched}
            onOpen={openCard}
          />
        )}

        {!busy && load === 'ready' && route.view === 'title' && (
          <TitlePage
            item={byId.get(route.id)}
            session={session}
            entryOf={entryOf}
            onWatched={setWatched}
            onEpisodeWatched={setEpisodeWatched}
            onTrack={toggleTrack}
          />
        )}

        {!booting && route.view === 'catalog' && (
          <TrackedTitle
            entry={entryOf(route.key, route.name)}
            session={session}
            onWatched={setWatched}
            onTrack={toggleTrack}
            onEpisodeWatched={setEpisodeWatched}
          />
        )}

        {route.view === 'connect' && (
          <Connect
            session={session}
            configuredPublicUrl={configPublicUrl}
            onDone={(next) => {
              setIgnoreConfig(false)
              if (next.kind === 'jellyfin') setConfigPublicUrl(next.publicUrl)
              setSession(next)
              go('#/')
            }}
            onOffline={() => {
              setIgnoreConfig(true)
              setSession({ kind: 'offline' })
              go('#/')
            }}
          />
        )}
      </main>
    </>
  )
}

function Header({
  session,
  active,
  initialQuery,
  onSubmitSearch,
}: {
  session: Session
  active: string
  initialQuery: string
  onSubmitSearch: (q: string) => void
}) {
  const lang = useLang()
  const [stuck, setStuck] = useState(false)
  const [query, setQuery] = useState(initialQuery)

  useEffect(() => setQuery(initialQuery), [initialQuery])

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const links = [
    { href: '#/', label: t('nav.discovery'), key: 'discovery' },
    { href: '#/film', label: t('nav.film'), key: 'film' },
    { href: '#/tv', label: t('nav.tv'), key: 'tv' },
    { href: '#/anime', label: t('nav.anime'), key: 'anime' },
  ]

  return (
    <header className="site-header" data-stuck={stuck}>
      <a className="wordmark" href="#/" aria-label={t('nav.home')}>
        Reelbase <span>jellyfin</span>
      </a>
      <nav className="nav-links" aria-label={t('nav.main')}>
        {links.map((link) => (
          <a key={link.key} href={link.href} aria-current={active === link.key ? 'page' : undefined}>
            {link.label}
          </a>
        ))}
      </nav>
      <div className="header-tools">
        <form
          className="search-field"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            onSubmitSearch(query.trim())
          }}
        >
          <label className="sr-only" htmlFor="search">
            {t('header.searchLabel')}
          </label>
          <input
            id="search"
            type="search"
            value={query}
            placeholder={t('header.searchPlaceholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </form>
        <div className="lang-switch" role="group" aria-label={t('header.language')}>
          {(['en', 'id'] as Lang[]).map((code) => (
            <button
              key={code}
              type="button"
              className="lang-btn"
              aria-pressed={lang === code}
              onClick={() => setLang(code)}
            >
              {code.toUpperCase()}
            </button>
          ))}
        </div>
        <a className="chip-connect" href="#/hubungkan">
          <span className="dot" data-live={session.kind === 'jellyfin'} aria-hidden="true" />
          {session.kind === 'jellyfin' ? session.userName : t('header.offline')}
        </a>
      </div>
    </header>
  )
}

/** The page exists so the nav has an honest entry; nothing is built behind it yet. */
function Discovery() {
  return (
    <>
      <div className="page-head">
        <h1>{t('nav.discovery')}</h1>
      </div>
      <EmptyState title={t('discovery.soon.title')} body={t('discovery.soon.body')} />
    </>
  )
}

function SearchResults({
  session,
  library,
  kind,
  query,
  entryOf,
  onTrack,
  onOpen,
}: {
  session: Session
  library: Item[]
  /** Section to search inside. Null searches films and series together. */
  kind: Kind | null
  query: string
  entryOf: (key: string, name?: string, year?: number) => TrackEntry | undefined
  onTrack: (card: CardData) => void
  onOpen: (card: CardData) => void
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [entries, setEntries] = useState<CatalogEntry[]>([])
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState<'all' | 'available' | 'missing'>('all')
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(0)

  useEffect(() => {
    if (session.kind !== 'jellyfin') {
      setState('error')
      setMessage(t('search.messageNoServer'))
      return
    }
    const term = query.trim()
    if (term.length < 2) {
      setState('idle')
      setEntries([])
      return
    }
    const ticket = ++latest.current
    setState('loading')
    const timer = window.setTimeout(() => {
      void searchCatalog(session, term, library)
        .then((found) => {
          if (latest.current !== ticket) return
          setEntries(found)
          setState('ready')
        })
        .catch((err: Error) => {
          if (latest.current !== ticket) return
          setMessage(err.message)
          setState('error')
        })
    }, 450)
    return () => window.clearTimeout(timer)
  }, [query, session, library, attempt])

  if (session.kind !== 'jellyfin') {
    return (
      <EmptyState
        title={t('search.needsServer.title')}
        body={t('search.needsServer.body')}
        action={
          <a className="btn btn-primary" href="#/hubungkan">
            {t('state.notConnected.action')}
          </a>
        }
      />
    )
  }

  if (query.trim().length < 2) {
    return (
      <>
        <div className="page-head">
          <h1>{t('search.title')}</h1>
        </div>
        <EmptyState title={t('search.tooShort.title')} body={t('search.tooShort.body')} />
      </>
    )
  }

  const ofKind = (card: CardData) =>
    kind === null
      ? true
      : kind === 'anime'
        ? Boolean(card.anime)
        : kind === 'film'
          ? card.type === 'Movie' && !card.anime
          : card.type === 'Series' && !card.anime
  const cards = entries.map(entryToCard).filter(ofKind)
  const available = cards.filter((card) => card.availability === 'available')
  const missing = cards.filter((card) => card.availability === 'missing')
  const counts = { all: cards.length, available: available.length, missing: missing.length }
  const visible = filter === 'all' ? cards : filter === 'available' ? available : missing

  return (
    <>
      <div className="page-head">
        <h1>{kind ? t('search.titleIn', { label: t(`nav.${kind}`) }) : t('search.title')}</h1>
      </div>

      <div className="filters" role="group" aria-label={t('search.filterAria')}>
        <button type="button" className="filter" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
          {t('common.all')} <span className="tally">{counts.all}</span>
        </button>
        <button
          type="button"
          className="filter"
          aria-pressed={filter === 'available'}
          onClick={() => setFilter('available')}
        >
          <IconAvailable /> {t('common.available')} <span className="tally">{counts.available}</span>
        </button>
        <button type="button" className="filter" aria-pressed={filter === 'missing'} onClick={() => setFilter('missing')}>
          <IconMissing /> {t('common.missing')} <span className="tally">{counts.missing}</span>
        </button>
        <span className="query-echo">“{query.trim()}”</span>
      </div>

      {state === 'loading' && (
        <div className="card-grid" aria-live="polite" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="skeleton" style={{ aspectRatio: '2 / 3' }} />
          ))}
        </div>
      )}

      {state === 'error' && (
        <EmptyState
          title={t('search.failed.title')}
          body={t('search.failed.body', { message })}
          action={
            <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
              {t('common.retry')}
            </button>
          }
        />
      )}

      {state === 'ready' && visible.length === 0 && (
        <EmptyState
          title={cards.length === 0 ? t('search.noResults', { query: query.trim() }) : t('search.noFilter')}
          body={cards.length === 0 ? t('search.noResults.body') : t('search.noFilter.body')}
          action={
            cards.length > 0 ? (
              <button type="button" className="btn" onClick={() => setFilter('all')}>
                {t('common.showAll')}
              </button>
            ) : undefined
          }
        />
      )}

      {state === 'ready' && visible.length > 0 && (
        <CardGrid
          cards={visible}
          session={session}
          trackedOf={(card) => Boolean(entryOf(card.key, card.name, card.year))}
          onTrack={onTrack}
          onOpen={onOpen}
        />
      )}
    </>
  )
}

/**
 * One page per kind, and every title on it comes from the reader's own catalogue. A file
 * in Jellyfin decides whether the card plays or carries the crossed cloud; the library on
 * its own never adds a title here.
 */
function KindPage({
  kind,
  track,
  library,
  session,
  entryOf,
  onWatched,
  onOpen,
}: {
  kind: Kind
  track: TrackEntry[]
  library: Item[]
  session: Session
  entryOf: (key: string, name?: string, year?: number) => TrackEntry | undefined
  onWatched: (card: CardData, next: boolean) => void
  onOpen: (card: CardData) => void
}) {
  const [filter, setFilter] = useState<'all' | 'available' | 'missing'>('all')

  // Three ways to find the file: the stitched id, a provider id, then the name and year.
  const byId = new Map(library.map((item) => [item.Id, item]))
  const byProvider = new Map<string, Item>()
  const byNameYear = new Map<string, Item>()
  for (const item of library) {
    for (const [provider, value] of Object.entries(item.ProviderIds ?? {})) {
      byProvider.set(`${provider.toLowerCase()}:${value}`, item)
    }
    byNameYear.set(`${normalizeName(item.Name)}|${item.ProductionYear ?? ''}`, item)
  }
  const resolve = (entry: TrackEntry): Item | undefined => {
    const byLocalId = entry.localId ? byId.get(entry.localId) : undefined
    if (byLocalId) return byLocalId
    for (const [provider, value] of Object.entries(entry.providerIds ?? {})) {
      const hit = byProvider.get(`${provider.toLowerCase()}:${value}`)
      if (hit) return hit
    }
    return byNameYear.get(`${normalizeName(entry.name)}|${entry.year ?? ''}`)
  }

  const label = t(`nav.${kind}`)
  const ofKind = (card: CardData) =>
    kind === 'anime'
      ? Boolean(card.anime)
      : kind === 'film'
        ? card.type === 'Movie' && !card.anime
        : card.type === 'Series' && !card.anime

  const cards = track.map((entry) => trackToCard(entry, resolve(entry))).filter(ofKind)
  const counts = {
    all: cards.length,
    available: cards.filter((card) => card.availability === 'available').length,
    missing: cards.filter((card) => card.availability === 'missing').length,
  }
  const visible =
    filter === 'all' ? cards : cards.filter((card) => card.availability === filter)

  return (
    <>
      <div className="page-head">
        <h1>{label}</h1>
      </div>

      {counts.all === 0 ? (
        <EmptyState
          title={t('kind.empty.title', { label: label.toLowerCase() })}
          body={t('kind.empty.body')}
          action={
            <button type="button" className="btn btn-primary" onClick={focusSearch}>
              {t('browse.openSearch')}
            </button>
          }
        />
      ) : (
        <>
          <div className="filters" role="group" aria-label={t('browse.filterAria')}>
            {(['all', 'available', 'missing'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className="filter"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {value === 'available' && <IconAvailable />}
                {value === 'missing' && <IconMissing />}
                {value === 'all' ? t('common.all') : value === 'available' ? t('common.available') : t('common.missing')}{' '}
                <span className="tally">{counts[value]}</span>
              </button>
            ))}
          </div>

          {visible.length > 0 ? (
            <CardGrid
              cards={visible}
              session={session}
              watchedOf={(card) => Boolean(entryOf(card.key, card.name, card.year)?.watched)}
              onWatched={onWatched}
              onOpen={onOpen}
            />
          ) : (
            <EmptyState
              title={filter === 'available' ? t('browse.noneAvailable.title') : t('browse.noneWaiting.title')}
              body={filter === 'available' ? t('browse.noneAvailable.body') : t('browse.noneWaiting.body')}
              action={
                <button type="button" className="btn" onClick={() => setFilter('all')}>
                  {t('common.showAll')}
                </button>
              }
            />
          )}
        </>
      )}
    </>
  )
}

function TitlePage({
  item,
  session,
  entryOf,
  onWatched,
  onTrack,
  onEpisodeWatched,
}: {
  item?: Item
  session: Session
  entryOf: (key: string, name?: string, year?: number) => TrackEntry | undefined
  onWatched: (card: CardData, next: boolean) => void
  onTrack: (card: CardData) => void
  onEpisodeWatched: (card: CardData, season: number, episode: number, next: boolean, episodeId?: string) => void
}) {
  const [episodes, setEpisodes] = useState<Item[]>([])
  const [season, setSeason] = useState(1)
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'ready'>('idle')
  const [error, setError] = useState('')
  const titleMeta = useTitleMeta(item, session)
  const seasonMeta = useSeasonMeta(session, item?.ProviderIds, season, item?.Type === 'Series')

  useEffect(() => {
    if (!item || item.Type !== 'Series' || session.kind !== 'jellyfin') return
    let cancelled = false
    setState('loading')
    void fetchEpisodes(session, item.Id)
      .then((list) => {
        if (cancelled) return
        setEpisodes(list)
        setSeason(list[0]?.ParentIndexNumber ?? 1)
        setState('ready')
      })
      .catch((err: Error) => {
        if (cancelled) return
        setError(err.message)
        setState('error')
      })
    return () => {
      cancelled = true
    }
  }, [item, session])

  if (!item) {
    return (
      <EmptyState
        title={t('detail.notFound.title')}
        body={t('detail.notFound.body')}
        action={
          <a className="btn btn-primary" href="#/">
            {t('detail.backToLibrary')}
          </a>
        }
      />
    )
  }

  const card = itemToCard(item)
  const entry = entryOf(card.key, card.name, card.year)
  const watched = Boolean(entry?.watched ?? item.UserData?.Played)
  const seasons = [...new Set(episodes.map((episode) => episode.ParentIndexNumber ?? 1))].sort((a, b) => a - b)
  const seasonEpisodes = episodes.filter((episode) => (episode.ParentIndexNumber ?? 1) === season)
  const isSeries = item.Type === 'Series'
  const play = playUrl(session, item)
  const actors = (item.People ?? []).filter((person) => person.Type === 'Actor').slice(0, 8)

  const seen = (episode: Item) =>
    episodeWatched(
      entry,
      episode.ParentIndexNumber ?? 1,
      episode.IndexNumber ?? 0,
      episode.UserData?.Played,
    )

  return (
    <>
      <section className="detail-hero">
        <div className="detail-bg">
          <Poster card={card} session={session} kind="backdrop" width={1600} eager />
        </div>
        <div className="detail-poster">
          <Poster card={card} session={session} kind="primary" width={480} eager />
        </div>
        <div>
          <p className="eyebrow">
            {isAnime(item) ? t('type.anime') : isSeries ? t('type.series') : t('type.film')}
            <span className="eyebrow-state">
              <IconAvailable /> {t('detail.inJellyfin')}
            </span>
          </p>
          <h1>{item.Name}</h1>
          <div className="meta-line">
            {[
              item.CommunityRating ? item.CommunityRating.toFixed(1) : '',
              item.ProductionYear ? String(item.ProductionYear) : '',
              isSeries
                ? episodeCount(item)
                  ? episodeCountText(episodeCount(item) ?? 0)
                  : ''
                : runtime(item.RunTimeTicks),
              item.OfficialRating ?? '',
              item.Studios?.[0]?.Name ?? '',
              ...(titleMeta?.genres ?? item.Genres ?? []),
            ]
              .filter(Boolean)
              .map((part, index) => (
                <span key={`${part}-${index}`} className={index === 0 ? 'rating' : undefined}>
                  {index > 0 && <span className="sep">· </span>}
                  {part}
                </span>
              ))}
          </div>
          {item.Taglines?.[0] && <p className="tagline">“{item.Taglines[0]}”</p>}
          <p className="overview">{titleMeta?.overview ?? item.Overview ?? t('overview.serverEmpty')}</p>
          <div className="actions">
            {play && (
              <a
                className="btn btn-primary"
                href={play}
                target="_blank"
                rel="noreferrer"
                aria-label={t('card.play', { name: item.Name })}
              >
                <IconPlay />
                {progressOf(item) > 0 ? t('detail.resume') : t('detail.play')}
              </a>
            )}
            <button
              type="button"
              className="btn"
              aria-pressed={Boolean(entry)}
              onClick={() => onTrack(card)}
              aria-label={
                entry ? t('card.remove', { name: item.Name }) : t('card.add', { name: item.Name })
              }
              title={entry ? t('detail.bookmarkHintOn') : t('detail.bookmarkHintOff')}
            >
              {entry ? <IconTracked /> : <IconUntracked />}
              {entry ? t('detail.bookmarked') : t('detail.bookmark')}
            </button>
          </div>
          <div className="status-field">
            <WatchedTick watched={watched} name={item.Name} onChange={(next) => onWatched(card, next)} />
          </div>
        </div>
      </section>

      <TrailerBlock session={session} providerIds={item.ProviderIds} type={card.type} name={item.Name} />

      {actors.length > 0 && (
        <section className="section" aria-label={t('detail.cast')}>
          <div className="section-head">
            <h2>{t('detail.cast')}</h2>
          </div>
          <ul className="cast">
            {actors.map((person) => (
              <li key={`${person.Name}-${person.Role ?? ''}`}>
                <strong>{person.Name}</strong>
                {person.Role && <span>{person.Role}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {isSeries && (
        <>
          <div className="seasons" role="tablist" aria-label={t('detail.seasons')}>
            {seasons.map((n) => {
              const total = episodes.filter((episode) => (episode.ParentIndexNumber ?? 1) === n).length
              return (
                <button
                  key={n}
                  type="button"
                  role="tab"
                  className="season-tab"
                  aria-selected={season === n}
                  onClick={() => setSeason(n)}
                >
                  {t('detail.season', { n })} <span className="season-count">{total}</span>
                </button>
              )
            })}
          </div>
          {state === 'loading' && (
            <div className="episodes" aria-live="polite">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="skeleton" style={{ height: 84 }} />
              ))}
            </div>
          )}
          {state === 'error' && (
            <EmptyState
              title={t('detail.episodesFailed.title')}
              body={t('detail.episodesFailed.body', { error })}
            />
          )}
          {state === 'ready' && seasonEpisodes.length === 0 && (
            <EmptyState
              title={t('detail.seasonEmpty.title')}
              body={t('detail.seasonEmpty.body')}
            />
          )}
          {state === 'ready' && seasonEpisodes.length > 0 && (
            <div className="episodes">
              {seasonEpisodes.map((episode) => (
                <div key={episode.Id} className="episode" data-watched={seen(episode)}>
                  <div className="ep-thumb">
                    <Poster card={itemToCard({ ...episode, Type: 'Movie' })} session={session} kind="primary" width={320} />
                  </div>
                  <div className="ep-body">
                    <span className="ep-code mono">{epCode(episode)}</span>
                    <h3 className="ep-title">{seasonMeta?.get(episode.IndexNumber ?? -1)?.name ?? episode.Name}</h3>
                    <p className="ep-overview">
                      {seasonMeta?.get(episode.IndexNumber ?? -1)?.overview ??
                        episode.Overview ??
                        t('overview.episodeEmpty')}
                    </p>
                  </div>
                  <div className="ep-side">
                    {playUrl(session, episode) && (
                      <a
                        className="ep-play"
                        href={playUrl(session, episode)}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={t('detail.episodePlay', { code: epCode(episode), name: episode.Name })}
                        title={t('card.playShort')}
                      >
                        <IconPlay />
                      </a>
                    )}
                    <span>{runtime(episode.RunTimeTicks)}</span>
                    <button
                      type="button"
                      className="ep-watched"
                      aria-pressed={seen(episode)}
                      aria-label={t('detail.episodeWatched', {
                        code: epCode(episode),
                        name: episode.Name,
                        state: seen(episode) ? t('detail.episodeWatchedOff') : t('detail.episodeWatchedOn'),
                      })}
                      onClick={() =>
                        onEpisodeWatched(
                          card,
                          episode.ParentIndexNumber ?? 1,
                          episode.IndexNumber ?? 0,
                          !seen(episode),
                          episode.Id,
                        )
                      }
                    >
                      {seen(episode) ? '✓' : '○'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </>
  )
}

function TrailerBlock({
  session,
  providerIds,
  type,
  name,
}: {
  session: Session
  providerIds?: Record<string, string>
  type: 'Movie' | 'Series'
  name: string
}) {
  const [trailer, setTrailer] = useState<{ name: string; url: string } | undefined>(undefined)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    let cancelled = false
    void fetchTrailer(session, providerIds, type).then((found) => {
      if (!cancelled) setTrailer(found)
    })
    return () => {
      cancelled = true
    }
  }, [session, providerIds, type])

  if (!trailer) return null

  return (
    <section className="section" aria-label={t('trailer.title')}>
      <div className="section-head">
        <h2>{t('trailer.title')}</h2>
        <span className="count">{trailer.name}</span>
      </div>
      {playing ? (
        <div className="trailer-frame">
          <iframe
            src={trailer.url}
            title={t('trailer.frame', { name })}
            width={960}
            height={540}
            allow="accelerometer; encrypted-media; picture-in-picture"
            allowFullScreen
            loading="lazy"
          />
        </div>
      ) : (
        <button type="button" className="btn" onClick={() => setPlaying(true)}>
          {t('trailer.play')}
        </button>
      )}
    </section>
  )
}

/**
 * A tracked title with no file behind it. Episodes come from TMDb, because the server has
 * no rows for a title it never scanned, and both ticks live in the store: nothing on this
 * page can reach Jellyfin.
 */
function TrackedTitle({
  entry,
  session,
  onWatched,
  onTrack,
  onEpisodeWatched,
}: {
  entry?: TrackEntry
  session: Session
  onWatched: (card: CardData, next: boolean) => void
  onTrack: (card: CardData) => void
  onEpisodeWatched: (card: CardData, season: number, episode: number, next: boolean) => void
}) {
  const [season, setSeason] = useState(1)
  const seasonCount = useSeasonCount(session, entry?.providerIds, entry?.type === 'Series')
  const seasonMeta = useSeasonMeta(session, entry?.providerIds, season, entry?.type === 'Series')

  if (!entry) {
    return (
      <EmptyState
        title={t('catalog.gone.title')}
        body={t('catalog.gone.body')}
        action={
          <button type="button" className="btn btn-primary" onClick={focusSearch}>
            {t('browse.openSearch')}
          </button>
        }
      />
    )
  }

  const card = trackToCard(entry)
  const isSeries = entry.type === 'Series'
  const numbers = seasonMeta ? [...seasonMeta.keys()].sort((a, b) => a - b) : []
  const seasons = seasonCount ? Array.from({ length: seasonCount }, (_, i) => i + 1) : [1]

  return (
    <>
      <section className="detail-hero">
        <div className="detail-bg">
          <Poster card={card} session={session} kind="backdrop" width={1600} eager />
        </div>
        <div className="detail-poster">
          <Poster card={card} session={session} kind="primary" width={480} eager />
        </div>
        <div>
          <p className="eyebrow">
            {entry.anime ? t('type.anime') : isSeries ? t('type.series') : t('type.film')}
            <span className="eyebrow-state" data-state="missing">
              <IconMissing />
              {t('detail.notInJellyfin')}
            </span>
          </p>
          <h1>{entry.name}</h1>
          <div className="meta-line">
            {[entry.year ? String(entry.year) : '', ...Object.entries(entry.providerIds ?? {}).map(([k, v]) => `${k} ${v}`)]
              .filter(Boolean)
              .map((part, index) => (
                <span key={`${part}-${index}`}>
                  {index > 0 && <span className="sep">· </span>}
                  {part}
                </span>
              ))}
          </div>
          <p className="overview">{entry.overview ?? t('overview.catalogEmpty')}</p>
          <div className="actions">
            <a
              className="btn"
              href={entry.anime ? '#/anime' : entry.type === 'Movie' ? '#/film' : '#/tv'}
            >
              {t('detail.backToLibrary')}
            </a>
            <button
              type="button"
              className="btn"
              aria-pressed="true"
              onClick={() => {
                onTrack(card)
                go(entry.anime ? '#/anime' : entry.type === 'Movie' ? '#/film' : '#/tv')
              }}
              aria-label={t('card.remove', { name: entry.name })}
              title={t('detail.bookmarkHintOn')}
            >
              <IconTracked />
              {t('detail.bookmarked')}
            </button>
          </div>
          <div className="status-field">
            <WatchedTick watched={Boolean(entry.watched)} name={entry.name} onChange={(next) => onWatched(card, next)} />
          </div>
          <p className="hint">{t('detail.missingHint')}</p>
        </div>
      </section>

      <TrailerBlock session={session} providerIds={entry.providerIds} type={entry.type} name={entry.name} />

      {isSeries && (
        <>
          <div className="seasons" role="tablist" aria-label={t('detail.seasons')}>
            {seasons.map((n) => (
              <button
                key={n}
                type="button"
                role="tab"
                className="season-tab"
                aria-selected={season === n}
                onClick={() => setSeason(n)}
              >
                {t('detail.season', { n })}
              </button>
            ))}
          </div>

          {numbers.length === 0 ? (
            <EmptyState title={t('detail.episodesUnknown.title')} body={t('detail.episodesUnknown.body')} />
          ) : (
            <div className="episodes">
              {numbers.map((number) => {
                const info = seasonMeta?.get(number)
                const seen = Boolean(entry.episodes?.[epKey(season, number)])
                return (
                  <div key={number} className="episode" data-flat="true" data-watched={seen}>
                    <div className="ep-body">
                      <span className="ep-code mono">{`M${season}·E${String(number).padStart(2, '0')}`}</span>
                      <h3 className="ep-title">{info?.name ?? `Episode ${number}`}</h3>
                      <p className="ep-overview">{info?.overview ?? t('overview.episodeEmpty')}</p>
                    </div>
                    <div className="ep-side">
                      <span className="mark" data-kind="missing">
                        <IconMissing />
                        <span className="sr-only">{t('detail.notInJellyfin')}</span>
                      </span>
                      <button
                        type="button"
                        className="ep-watched"
                        aria-pressed={seen}
                        aria-label={t('detail.episodeWatched', {
                          code: `M${season}·E${number}`,
                          name: info?.name ?? `Episode ${number}`,
                          state: seen ? t('detail.episodeWatchedOff') : t('detail.episodeWatchedOn'),
                        })}
                        onClick={() => onEpisodeWatched(card, season, number, !seen)}
                      >
                        {seen ? '✓' : '○'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}
    </>
  )
}

function Connect({
  session,
  configuredPublicUrl,
  onDone,
  onOffline,
}: {
  session: Session
  configuredPublicUrl: string
  onDone: (session: Session) => void
  onOffline: () => void
}) {
  const [base, setBase] = useState(session.kind === 'jellyfin' ? session.base : 'http://localhost:8096')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [mode, setMode] = useState<'login' | 'key'>('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    const address = base.trim()
    const isRelative = address.startsWith('/')
    // A relative address is served through the dev proxy, so playing still needs a real one.
    const playAddress =
      isRelative && !configuredPublicUrl
        ? ((await loadServerConfig())?.publicUrl ?? '')
        : isRelative
          ? configuredPublicUrl
          : address
    if (isRelative && !playAddress) {
      setBusy(false)
      setError(t('connect.relativeError'))
      return
    }
    try {
      const next =
        mode === 'login'
          ? await login(address, username.trim(), password, playAddress)
          : await connectWithKey(address, apiKey.trim(), playAddress)
      onDone(next)
    } catch (err) {
      const detail = (err as Error).message.replace(/\.+$/, '')
      setError(t('connect.failed', { address, detail }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>{t('connect.title')}</h1>
        <p>
          {session.kind === 'jellyfin'
            ? t('connect.connected', { base: session.base, name: session.userName })
            : t('connect.intro')}
        </p>
      </div>
      <div className="panel" style={{ marginTop: 22 }}>
        <form onSubmit={submit}>
          {error && <p className="form-error">{error}</p>}
          <label className="field">
            <span>{t('connect.server')}</span>
            <input
              type="text"
              inputMode="url"
              value={base}
              onChange={(event) => setBase(event.target.value)}
              required
              spellCheck={false}
              placeholder={t('connect.serverPlaceholder')}
            />
            <small>{t('connect.serverHint')}</small>
          </label>

          <div className="status-row" role="group" aria-label={t('connect.modeAria')} style={{ marginBottom: 16 }}>
            <button type="button" className="btn" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>
              {t('connect.username')}
            </button>
            <button type="button" className="btn" aria-pressed={mode === 'key'} onClick={() => setMode('key')}>
              API key
            </button>
          </div>

          {mode === 'login' ? (
            <>
              <label className="field">
                <span>{t('connect.username')}</span>
                <input
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="username"
                  required
                />
              </label>
              <label className="field">
                <span>{t('connect.password')}</span>
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                />
              </label>
            </>
          ) : (
            <label className="field">
              <span>{t('connect.apiKey')}</span>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                required
                spellCheck={false}
              />
              <small>{t('connect.apiKeyHint')}</small>
            </label>
          )}

          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? t('connect.busy') : t('connect.submit')}
            </button>
            {session.kind !== 'jellyfin' && (
              <button type="button" className="btn" onClick={onOffline}>
                {t('connect.stayOffline')}
              </button>
            )}
          </div>
        </form>
        {session.kind === 'jellyfin' && (
          <div className="actions" style={{ marginTop: 14 }}>
            <button type="button" className="btn" onClick={onOffline}>
              {t('connect.disconnect')}
            </button>
          </div>
        )}
        <p className="hint">{t('connect.hint')}</p>
      </div>
    </>
  )
}
