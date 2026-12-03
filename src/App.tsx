import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogEntry, Item, Session } from './types'
import {
  connectWithKey,
  fetchEpisodes,
  fetchLibrary,
  fetchResume,
  login,
  playUrl,
  serverDashboardUrl,
  setFavorite,
  setPlayed,
} from './jellyfin'
import { fetchTrailer, findCatalogEntry, searchCatalog } from './catalog'
import { applyDocumentLang, episodeCount as episodeCountText, getLang, setLang, t, titleCount, useLang, type Lang } from './lang'
import { fetchSeasonMeta, fetchTitleMeta, type EpisodeMeta, type TitleMeta } from './meta'
import { IconAvailable, IconDone, IconLater, IconMissing, IconPlay, IconTracked, IconUntracked, IconWatching } from './icons'
import {
  Card,
  CardGrid,
  EmptyState,
  Poster,
  Rail,
  RailSkeleton,
  StatusCycle,
  epCode,
  episodeCount,
  entryToCard,
  isAnime,
  itemToCard,
  progressOf,
  runtime,
  statusLabel,
  trackFromCard,
  type CardData,
} from './components'
import {
  clearSession,
  configIgnored,
  readRawSession,
  readTrack,
  saveSession,
  setConfigIgnored,
  writeTrack,
  type TrackEntry,
  type TrackStatus,
} from './store'
import { loadServerConfig } from './config'
import { normalizeName } from './identity'

type Kind = 'film' | 'tv' | 'anime'

type Route =
  | { view: 'discover'; q: string }
  | { view: 'browse'; kind: Kind }
  | { view: 'list' }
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
  item: Item | undefined,
  session: Session,
  season: number,
  enabled: boolean,
): Map<number, EpisodeMeta> | undefined {
  const [meta, setMeta] = useState<Map<number, EpisodeMeta> | undefined>(undefined)
  const lang = getLang()
  const id = item?.Id ?? ''
  const tmdbId = item?.ProviderIds?.Tmdb

  useEffect(() => {
    if (!item || !enabled || !tmdbId) {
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
  }, [id, tmdbId, season, lang, session, enabled])

  return meta
}

const parseHash = (): Route => {
  const raw = location.hash.replace(/^#\/?/, '')
  const [path, qs] = raw.split('?')
  const params = new URLSearchParams(qs ?? '')
  if (path === 'film' || path === 'tv' || path === 'anime') return { view: 'browse', kind: path }
  if (path === 'daftar') return { view: 'list' }
  if (path.startsWith('judul/')) return { view: 'title', id: decodeURIComponent(path.slice(6)) }
  if (path.startsWith('katalog/'))
    return { view: 'catalog', key: decodeURIComponent(path.slice(8)), name: params.get('n') ?? '' }
  if (path === 'hubungkan') return { view: 'connect' }
  return { view: 'discover', q: params.get('q') ?? '' }
}

const go = (hash: string) => {
  location.hash = hash
}

/** "Open search" buttons land on the header field itself, not on another page. */
const focusSearch = () => document.getElementById('search')?.focus()

const initialSession = (): Session => {
  const saved = readRawSession<Session>()
  if (saved?.kind === 'jellyfin' && saved.token) {
    return { ...saved, publicUrl: saved.publicUrl || saved.base }
  }
  return { kind: 'offline' }
}

export default function App() {
  const [session, setSession] = useState<Session>(initialSession)
  const [items, setItems] = useState<Item[]>([])
  const [resume, setResume] = useState<Item[]>([])
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState('')
  const [configError, setConfigError] = useState('')
  const [configPublicUrl, setConfigPublicUrl] = useState(
    session.kind === 'jellyfin' ? session.publicUrl : '',
  )
  const [booting, setBooting] = useState(session.kind !== 'jellyfin')
  const [route, setRoute] = useState<Route>(parseHash)
  const [track, setTrack] = useState<TrackEntry[]>(readTrack)
  const lang = useLang()

  useEffect(() => {
    applyDocumentLang()
  }, [])

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash())
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // A session saved before the key existed still needs it, so the title pages can reach
  // TMDb. Nothing else about the stored session is touched.
  useEffect(() => {
    if (session.kind !== 'jellyfin' || session.tmdbApiKey || configIgnored()) return
    let cancelled = false
    void loadServerConfig().then((config) => {
      if (cancelled || !config?.tmdbApiKey) return
      setSession((prev) =>
        prev.kind === 'jellyfin' ? { ...prev, tmdbApiKey: config.tmdbApiKey } : prev,
      )
    })
    return () => {
      cancelled = true
    }
  }, [session])

  // The install script leaves credentials behind so nobody has to type a password here.
  useEffect(() => {
    if (session.kind === 'jellyfin' || configIgnored()) {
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
        setConfigIgnored(false)
        saveSession(next)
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
  }, [session])

  useEffect(() => {
    let cancelled = false
    if (session.kind === 'offline') {
      setItems([])
      setResume([])
      setLoad('ready')
      return
    }
    setLoad('loading')
    setError('')
    Promise.all([fetchLibrary(session), fetchResume(session)])
      .then(([library, resumeItems]) => {
        if (cancelled) return
        setItems(library)
        setResume(resumeItems)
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

  const persistTrack = useCallback((next: TrackEntry[]) => {
    writeTrack(next)
    setTrack(next)
  }, [])

  /**
   * A bookmark can be found by key, or by name and year when it was saved before keys were
   * unified. Mutating by key alone left the old entry behind and grew a duplicate.
   */
  const findEntry = useCallback(
    (card: CardData) =>
      track.find((entry) => entry.key === card.key) ??
      track.find(
        (entry) => normalizeName(entry.name) === normalizeName(card.name) && entry.year === card.year,
      ),
    [track],
  )

  const toggleTrack = useCallback(
    (card: CardData) => {
      const existing = findEntry(card)
      if (existing) {
        persistTrack(track.filter((entry) => entry !== existing))
        return
      }
      persistTrack([{ ...trackFromCard(card, 'later') }, ...track])
    },
    [findEntry, persistTrack, track],
  )

  // Undefined clears the bookmark: the same control both sets and removes.
  const setStatus = useCallback(
    (card: CardData, status: TrackStatus | undefined) => {
      const existing = findEntry(card)
      if (!status) {
        if (existing) persistTrack(track.filter((entry) => entry !== existing))
        return
      }
      if (!existing) {
        persistTrack([{ ...trackFromCard(card, status) }, ...track])
        return
      }
      // Rewrite the key as well, so the old identity heals instead of lingering.
      persistTrack(
        track.map((entry) =>
          entry === existing ? { ...entry, key: card.key, status, localId: card.localId ?? entry.localId } : entry,
        ),
      )
    },
    [findEntry, persistTrack, track],
  )

  // Exact key first, then name and year: bookmarks saved before keys were unified still
  // resolve, and a title keeps its status after a server rebuild changes its id.
  const trackOf = useCallback(
    (key: string, name?: string, year?: number) => {
      const exact = track.find((entry) => entry.key === key)
      if (exact) return exact.status
      if (!name) return undefined
      const loose = track.find(
        (entry) => normalizeName(entry.name) === normalizeName(name) && entry.year === year,
      )
      return loose?.status
    },
    [track],
  )

  const openCard = useCallback((card: CardData) => {
    go(card.localId ? `#/judul/${card.localId}` : `#/katalog/${card.key}?n=${encodeURIComponent(card.name)}`)
  }, [])

  const byId = useMemo(() => new Map(items.map((item) => [item.Id, item])), [items])
  const busy = booting || load === 'loading'

  const activeNav =
    route.view === 'browse' ? route.kind : route.view === 'list' ? 'list' : 'discover'

  return (
    <>
      <Header
        session={session}
        active={activeNav}
        lang={lang}
        initialQuery={route.view === 'discover' ? route.q : ''}
        onSubmitSearch={(q) => go(q ? `#/?q=${encodeURIComponent(q)}` : '#/')}
      />

      <main className="page" id="main">
        {busy && route.view === 'discover' && (
          <>
            <div className="billboard" aria-hidden="true">
              <div className="billboard-media skeleton" />
            </div>
            <RailSkeleton />
            <RailSkeleton />
          </>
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

        {!busy && load === 'ready' && route.view === 'discover' &&
          (route.q ? (
            <SearchResults
              session={session}
              library={items}
              query={route.q}
              trackOf={trackOf}
              onStatus={setStatus}
              onOpen={openCard}
            />
          ) : (
            <Discovery
              items={items}
              resume={resume}
              session={session}
              configError={configError}
              trackOf={trackOf}
              onTrack={toggleTrack}
              onOpen={openCard}
            />
          ))}

        {!busy && load === 'ready' && route.view === 'browse' && (
          <Browse
            kind={route.kind}
            items={items}
            track={track}
            session={session}
            trackOf={trackOf}
            onStatus={setStatus}
            onOpen={openCard}
          />
        )}

        {!busy && load === 'ready' && route.view === 'list' && (
          <TrackList
            entries={track}
            library={items}
            session={session}
            onStatus={setStatus}
            onRemove={(key) => persistTrack(track.filter((entry) => entry.key !== key))}
            onOpen={openCard}
          />
        )}

        {!busy && load === 'ready' && route.view === 'title' && (
          <TitlePage
            item={byId.get(route.id)}
            session={session}
            trackOf={trackOf}
            onStatus={setStatus}
            onFavorite={async (item, on) => {
              if (session.kind !== 'jellyfin') return
              await setFavorite(session, item.Id, on)
            }}
            onEpisodeWatched={async (episode, watched) => {
              if (session.kind === 'jellyfin') await setPlayed(session, episode.Id, watched)
            }}
          />
        )}

        {!booting && route.view === 'catalog' && (
          <CatalogPage
            session={session}
            library={items}
            entryKey={route.key}
            entryName={route.name}
            trackOf={trackOf}
            onStatus={setStatus}
          />
        )}

        {route.view === 'connect' && (
          <Connect
            session={session}
            configuredPublicUrl={configPublicUrl}
            onDone={(next) => {
              setConfigIgnored(false)
              saveSession(next)
              if (next.kind === 'jellyfin') setConfigPublicUrl(next.publicUrl)
              setSession(next)
              go('#/')
            }}
            onOffline={() => {
              clearSession()
              setConfigIgnored(true)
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
  lang,
  initialQuery,
  onSubmitSearch,
}: {
  session: Session
  active: string
  lang: Lang
  initialQuery: string
  onSubmitSearch: (q: string) => void
}) {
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
    { href: '#/', label: t('nav.browse'), key: 'discover' },
    { href: '#/film', label: t('nav.film'), key: 'film' },
    { href: '#/tv', label: t('nav.tv'), key: 'tv' },
    { href: '#/anime', label: t('nav.anime'), key: 'anime' },
    { href: '#/daftar', label: t('nav.list'), key: 'list' },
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

function Discovery({
  items,
  resume,
  session,
  configError,
  trackOf,
  onTrack,
  onOpen,
}: {
  items: Item[]
  resume: Item[]
  session: Session
  configError: string
  trackOf: (key: string, name?: string, year?: number) => TrackStatus | undefined
  onTrack: (card: CardData) => void
  onOpen: (card: CardData) => void
}) {
  // Picked above the early returns so the metadata hook below keeps a stable order.
  const featuredItem =
    resume[0] ?? [...items].sort((a, b) => (b.ProductionYear ?? 0) - (a.ProductionYear ?? 0))[0]
  const featuredMeta = useTitleMeta(featuredItem, session)

  if (session.kind === 'offline') {
    return (
      <EmptyState
        title={t('state.notConnected.title')}
        body={t('state.notConnected.body')}
        action={
          <div className="actions">
            <a className="btn btn-primary" href="#/hubungkan">
              {t('state.notConnected.action')}
            </a>
          </div>
        }
      />
    )
  }

  if (items.length === 0) {
    return (
      <EmptyState
        title={t('state.emptyLibrary.title')}
        body={t('state.emptyLibrary.body')}
        action={
          <div className="actions">
            {serverDashboardUrl(session) && (
              <a className="btn btn-primary" href={serverDashboardUrl(session)} target="_blank" rel="noreferrer">
                {t('state.emptyLibrary.dashboard')}
              </a>
            )}
            <a className="btn" href="#/">
              {t('state.emptyLibrary.search')}
            </a>
          </div>
        }
      />
    )
  }

  const cards = items.map(itemToCard)
  const resumeCards = resume.map(itemToCard)
  const films = cards.filter((card) => card.type === 'Movie' && !card.anime)
  const series = cards.filter((card) => card.type === 'Series' && !card.anime)
  const anime = cards.filter((card) => card.anime)

  const featured = itemToCard(featuredItem)
  const featuredProgress = progressOf(featuredItem)
  const play = playUrl(session, featuredItem)

  const genres = new Map<string, CardData[]>()
  for (const card of cards) {
    for (const genre of card.genres ?? []) {
      if (genre === 'Anime') continue
      const bucket = genres.get(genre) ?? []
      if (bucket.length < 12) bucket.push(card)
      genres.set(genre, bucket)
    }
  }
  const genreRails = [...genres.entries()].filter(([, list]) => list.length >= 2).slice(0, 3)

  const railProps = { session, trackOf, onTrack, onOpen }

  return (
    <>
      {configError && (
        <div className="notice">
          <strong>{t('common.notice')}</strong>
          <p>{configError}</p>
          <a className="link-more" href="#/hubungkan">
            {t('state.serverDown.configure')}
          </a>
        </div>
      )}

      <section className="billboard" aria-label={t('discover.featuredAria', { name: featured.name })}>
        <div className="billboard-media">
          <Poster card={featured} session={session} kind="backdrop" width={1600} eager />
        </div>
        <div className="billboard-body">
          <p className="eyebrow">{featuredProgress > 0 ? t('discover.resume') : t('discover.featured')}</p>
          <h1>{featured.name}</h1>
          <div className="meta-line">
            {[
              featuredItem.CommunityRating ? featuredItem.CommunityRating.toFixed(1) : '',
              featured.year ? String(featured.year) : '',
              featuredItem.Type === 'Series'
                ? episodeCount(featuredItem)
                  ? episodeCountText(episodeCount(featuredItem) ?? 0)
                  : ''
                : runtime(featuredItem.RunTimeTicks),
              featuredItem.OfficialRating ?? '',
              ...((featuredMeta?.genres ?? featured.genres)?.slice(0, 2) ?? []),
            ]
              .filter(Boolean)
              .map((part, index) => (
                <span key={`${part}-${index}`} className={index === 0 ? 'rating' : undefined}>
                  {index > 0 && <span className="sep">· </span>}
                  {part}
                </span>
              ))}
          </div>
          <p className="overview">{featuredMeta?.overview ?? featuredItem.Overview ?? t('overview.serverEmpty')}</p>
          <div className="actions">
            {play && (
              <a className="btn btn-primary" href={play} target="_blank" rel="noreferrer">
                {featuredProgress > 0 ? t('discover.playResume') : t('discover.play')}
              </a>
            )}
            <a className="btn" href={`#/judul/${featuredItem.Id}`}>
              {t('discover.details')}
            </a>
          </div>
        </div>
      </section>

      <Rail
        title={t('discover.resume')}
        count={resumeCards.length ? titleCount(resumeCards.length) : undefined}
        cards={resumeCards}
        {...railProps}
      />
      <Rail title={t('type.film')} count={titleCount(films.length)} cards={films} {...railProps} />
      <Rail title={t('type.series')} count={titleCount(series.length)} cards={series} {...railProps} />
      <Rail
        title={t('type.anime')}
        count={titleCount(anime.length)}
        shape="poster"
        cards={anime}
        {...railProps}
      />
      {genreRails.map(([genre, list]) => (
        <Rail key={genre} title={genre} cards={list} {...railProps} />
      ))}
    </>
  )
}

function SearchResults({
  session,
  library,
  query,
  trackOf,
  onStatus,
  onOpen,
}: {
  session: Session
  library: Item[]
  query: string
  trackOf: (key: string, name?: string, year?: number) => TrackStatus | undefined
  onStatus: (card: CardData, status: TrackStatus | undefined) => void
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

  const cards = entries.map(entryToCard)
  const available = cards.filter((card) => card.availability === 'available')
  const missing = cards.filter((card) => card.availability === 'missing')
  const counts = { all: cards.length, available: available.length, missing: missing.length }
  const visible = filter === 'all' ? cards : filter === 'available' ? available : missing

  return (
    <>
      <div className="page-head">
        <h1>{t('search.title')}</h1>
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
        <CardGrid cards={visible} session={session} trackOf={trackOf} onTrack={() => {}} onStatus={onStatus} onOpen={onOpen} />
      )}
    </>
  )
}

function Browse({
  kind,
  items,
  track,
  session,
  trackOf,
  onStatus,
  onOpen,
}: {
  kind: Kind
  items: Item[]
  track: TrackEntry[]
  session: Session
  trackOf: (key: string, name?: string, year?: number) => TrackStatus | undefined
  onStatus: (card: CardData, status: TrackStatus | undefined) => void
  onOpen: (card: CardData) => void
}) {
  const [filter, setFilter] = useState<'all' | 'available' | 'missing'>('all')

  const label = t(`nav.${kind === 'film' ? 'film' : kind === 'tv' ? 'tv' : 'anime'}`)
  const wanted = (card: CardData) =>
    kind === 'anime'
      ? card.anime
      : kind === 'film'
        ? card.type === 'Movie' && !card.anime
        : card.type === 'Series' && !card.anime

  const onDisk = items.map(itemToCard).filter(wanted)
  const onDiskIds = new Set(onDisk.map((card) => card.localId))

  // Bookmarked titles with no file still belong in the gallery: the card says so.
  const onlyTracked: CardData[] = track
    .filter((entry) => !entry.localId || !onDiskIds.has(entry.localId))
    .map((entry) => ({
      key: entry.key,
      name: entry.name,
      type: entry.type,
      year: entry.year,
      availability: 'missing' as const,
      imageUrl: entry.imageUrl,
      genres: entry.genres,
      anime: entry.anime,
    }))
    .filter(wanted)

  const counts = { all: onDisk.length + onlyTracked.length, available: onDisk.length, missing: onlyTracked.length }
  const showOnDisk = filter !== 'missing'
  const showTracked = filter !== 'available'

  return (
    <>
      <div className="page-head">
        <h1>{label}</h1>
      </div>

      <div className="filters" role="group" aria-label={t('browse.filterAria')}>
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
      </div>

      {counts.all === 0 ? (
        <EmptyState
          title={t('browse.empty.title', { label: label.toLowerCase() })}
          body={t('browse.empty.body')}
          action={
            <button type="button" className="btn btn-primary" onClick={focusSearch}>
              {t('browse.openSearch')}
            </button>
          }
        />
      ) : (
        <>
          {showOnDisk && onDisk.length > 0 && (
            <section className="shelf" aria-label={t('browse.onDiskAria', { label })}>
              <div className="shelf-head">
                <h2>{t('browse.onDisk')}</h2>
                <span className="count">{onDisk.length}</span>
              </div>
              <div className="rail" data-shape="poster">
                {onDisk.map((card) => (
                  <Card
                    key={card.key}
                    card={card}
                    session={session}
                    shape="poster"
                    tracked={trackOf(card.key)}
                    onStatus={onStatus}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            </section>
          )}

          {showTracked && onlyTracked.length > 0 && (
            <section className="shelf" aria-label={t('browse.trackedAria')}>
              <div className="shelf-head">
                <h2>{t('browse.tracked')}</h2>
                <span className="count">{onlyTracked.length}</span>
              </div>
              <div className="collage">
                {onlyTracked.map((card) => (
                  <Card
                    key={card.key}
                    card={card}
                    session={session}
                    shape="poster"
                    tracked={trackOf(card.key)}
                    onStatus={onStatus}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            </section>
          )}

          {filter !== 'all' && (filter === 'available' ? onDisk.length === 0 : onlyTracked.length === 0) && (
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

function TrackList({
  entries,
  library,
  session,
  onStatus,
  onRemove,
  onOpen,
}: {
  entries: TrackEntry[]
  library: Item[]
  session: Session
  onStatus: (card: CardData, status: TrackStatus | undefined) => void
  onRemove: (key: string) => void
  onOpen: (card: CardData) => void
}) {
  const buckets: TrackStatus[] = ['watching', 'later', 'done']
  const STATUS_ICON: Record<TrackStatus, (props: { title?: string }) => React.ReactElement> = {
    watching: IconWatching,
    later: IconLater,
    done: IconDone,
  }

  // A bookmark saved from search has no local id yet. Match by id first, then by name,
  // so a title that was downloaded later stops claiming to be missing.
  const byId = new Map(library.map((item) => [item.Id, item]))
  const byName = new Map(library.map((item) => [item.Name.toLowerCase().trim(), item]))
  const resolve = (entry: TrackEntry) =>
    (entry.localId ? byId.get(entry.localId) : undefined) ?? byName.get(entry.name.toLowerCase().trim())

  const toCard = (entry: TrackEntry): CardData => {
    const local = resolve(entry)
    if (local) return { ...itemToCard(local), key: entry.key }
    return {
      key: entry.key,
      name: entry.name,
      type: entry.type,
      year: entry.year,
      availability: 'missing',
      imageUrl: entry.imageUrl,
      genres: entry.genres,
      anime: entry.anime,
    }
  }

  const unique = entries.filter((entry, index) => entries.findIndex((e) => e.key === entry.key) === index)

  if (unique.length === 0) {
    return (
      <>
        <div className="page-head">
          <h1>{t('nav.list')}</h1>
          <p>{t('list.lead')}</p>
        </div>
        <EmptyState
          title={t('list.empty.title')}
          body={t('list.empty.body')}
          extra={
            <ul className="list-legend" aria-label={t('list.legend')}>
              {(['later', 'watching', 'done'] as TrackStatus[]).map((status) => {
                const Icon = STATUS_ICON[status]
                return (
                  <li key={status}>
                    <span className="chip-connect" data-state={status}>
                      <Icon />
                      {statusLabel(status)}
                    </span>
                  </li>
                )
              })}
            </ul>
          }
          action={
            <>
              <p className="hint">{t('list.empty.tail')}</p>
              <button type="button" className="btn btn-primary" onClick={focusSearch}>
                {t('browse.openSearch')}
              </button>
            </>
          }
        />
      </>
    )
  }

  return (
    <>
      <div className="page-head">
        <h1>{t('nav.list')}</h1>
        <p>{t('list.lead')}</p>
      </div>
      {buckets.map((status) => {
        const list = unique.filter((entry) => entry.status === status)
        if (list.length === 0) return null
        return (
          <section key={status} className="shelf" aria-label={statusLabel(status)}>
            <div className="shelf-head">
              <h2>{statusLabel(status)}</h2>
              <span className="count">{list.length}</span>
            </div>
            <div className="rail" data-shape="poster">
              {list.map((entry) => {
                const card = toCard(entry)
                return (
                  <div key={entry.key} className="track-row">
                    <Card
                      card={card}
                      session={session}
                      shape="poster"
                      tracked={status}
                      onTrack={() => onRemove(entry.key)}
                      onOpen={onOpen}
                    />
                    <div className="track-move">
                      <StatusCycle
                        value={status}
                        variant="compact"
                        onChange={(next) => onStatus(card, next)}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}
    </>
  )
}

function TitlePage({
  item,
  session,
  trackOf,
  onStatus,
  onFavorite,
  onEpisodeWatched,
}: {
  item?: Item
  session: Session
  trackOf: (key: string, name?: string, year?: number) => TrackStatus | undefined
  onStatus: (card: CardData, status: TrackStatus | undefined) => void
  onFavorite: (item: Item, on: boolean) => Promise<void>
  onEpisodeWatched: (episode: Item, watched: boolean) => Promise<void>
}) {
  const [episodes, setEpisodes] = useState<Item[]>([])
  const [season, setSeason] = useState(1)
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'ready'>('idle')
  const [error, setError] = useState('')
  const titleMeta = useTitleMeta(item, session)
  const seasonMeta = useSeasonMeta(item, session, season, item?.Type === 'Series')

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
  const tracked = trackOf(card.key)
  const seasons = [...new Set(episodes.map((episode) => episode.ParentIndexNumber ?? 1))].sort((a, b) => a - b)
  const seasonEpisodes = episodes.filter((episode) => (episode.ParentIndexNumber ?? 1) === season)
  const isSeries = item.Type === 'Series'
  const play = playUrl(session, item)
  const actors = (item.People ?? []).filter((person) => person.Type === 'Actor').slice(0, 8)

  const toggleWatched = async (episode: Item) => {
    const next = !episode.UserData?.Played
    setEpisodes((prev) =>
      prev.map((entry) => (entry.Id === episode.Id ? { ...entry, UserData: { ...entry.UserData, Played: next } } : entry)),
    )
    try {
      await onEpisodeWatched(episode, next)
    } catch {
      setEpisodes((prev) =>
        prev.map((entry) =>
          entry.Id === episode.Id ? { ...entry, UserData: { ...entry.UserData, Played: !next } } : entry,
        ),
      )
    }
  }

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
              aria-pressed={Boolean(item.UserData?.IsFavorite)}
              onClick={() => void onFavorite(item, !item.UserData?.IsFavorite)}
              aria-label={
                item.UserData?.IsFavorite
                  ? t('detail.favoriteRemove', { name: item.Name })
                  : t('detail.favoriteAdd', { name: item.Name })
              }
              title={t('detail.favoriteHint')}
            >
              {item.UserData?.IsFavorite ? <IconTracked /> : <IconUntracked />}
              {t('detail.favorite')}
            </button>
          </div>
          <div className="status-field">
            <span className="status-label">{t('status.label')}</span>
            <StatusCycle value={tracked} onChange={(next) => onStatus(card, next)} />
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
                <div key={episode.Id} className="episode" data-watched={episode.UserData?.Played === true}>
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
                      aria-pressed={episode.UserData?.Played === true}
                      aria-label={t('detail.episodeWatched', {
                        code: epCode(episode),
                        name: episode.Name,
                        state: episode.UserData?.Played
                          ? t('detail.episodeWatchedOff')
                          : t('detail.episodeWatchedOn'),
                      })}
                      onClick={() => void toggleWatched(episode)}
                    >
                      {episode.UserData?.Played ? '✓' : '○'}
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

function CatalogPage({
  session,
  library,
  entryKey,
  entryName,
  trackOf,
  onStatus,
}: {
  session: Session
  library: Item[]
  entryKey: string
  entryName: string
  trackOf: (key: string, name?: string, year?: number) => TrackStatus | undefined
  onStatus: (card: CardData, status: TrackStatus | undefined) => void
}) {
  const [entry, setEntry] = useState<CatalogEntry | undefined>(undefined)
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading')
  const [error, setError] = useState('')

  useEffect(() => {
    if (session.kind !== 'jellyfin' || !entryName) {
      setState('missing')
      return
    }
    let cancelled = false
    setState('loading')
    void findCatalogEntry(session, library, entryKey, entryName)
      .then((found) => {
        if (cancelled) return
        if (found) {
          setEntry(found)
          setState('ready')
        } else {
          setState('missing')
        }
      })
      .catch((err: Error) => {
        if (cancelled) return
        setError(err.message)
        setState('error')
      })
    return () => {
      cancelled = true
    }
  }, [session, library, entryKey, entryName])

  if (state === 'loading') {
    return (
      <div className="section" aria-live="polite">
        <div className="skeleton" style={{ height: 220 }} />
      </div>
    )
  }

  if (state === 'error') {
    return <EmptyState title={t('catalog.failed.title')} body={t('catalog.failed.body', { error })} />
  }

  if (state === 'missing' || !entry) {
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

  const card = entryToCard(entry)
  const tracked = trackOf(card.key)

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
            {entry.anime ? t('type.anime') : entry.type === 'Series' ? t('type.series') : t('type.film')} ·{' '}
            {entry.source}
            <span className="eyebrow-state" data-state={entry.availability}>
              {entry.availability === 'available' ? <IconAvailable /> : <IconMissing />}
              {entry.availability === 'available' ? t('detail.inJellyfin') : t('detail.notInJellyfin')}
            </span>
          </p>
          <h1>{entry.name}</h1>
          <div className="meta-line">
            {[entry.year ? String(entry.year) : '', ...Object.entries(entry.providerIds).map(([k, v]) => `${k} ${v}`)]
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
            <a className="btn" href="#/">
              {t('detail.backToSearch')}
            </a>
          </div>
          <div className="status-field">
            <span className="status-label">{t('status.label')}</span>
            <StatusCycle value={tracked} onChange={(next) => onStatus(card, next)} />
          </div>
          <p className="hint">{t('detail.missingHint')}</p>
        </div>
      </section>

      <TrailerBlock session={session} providerIds={entry.providerIds} type={entry.type} name={entry.name} />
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
