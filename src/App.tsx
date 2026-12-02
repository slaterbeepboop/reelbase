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
import { IconAvailable, IconDone, IconLater, IconMissing, IconPlay, IconTracked, IconUntracked, IconWatching } from './icons'
import {
  Card,
  CardGrid,
  EmptyState,
  Poster,
  Rail,
  RailSkeleton,
  STATUS_LABEL,
  StatusCycle,
  epCode,
  episodeCount,
  entryToCard,
  isAnime,
  itemToCard,
  progressOf,
  runtime,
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

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash())
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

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
            title="Server Jellyfin tidak menjawab"
            body={`Panggilan ke ${session.kind === 'jellyfin' ? session.publicUrl : 'server'} gagal: ${error}`}
            action={
              <div className="actions">
                <button type="button" className="btn btn-primary" onClick={() => setSession({ ...session })}>
                  Coba lagi
                </button>
                <a className="btn" href="#/hubungkan">
                  Atur sambungan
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
  initialQuery,
  onSubmitSearch,
}: {
  session: Session
  active: string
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
    { href: '#/', label: 'Jelajah', key: 'discover' },
    { href: '#/film', label: 'Film', key: 'film' },
    { href: '#/tv', label: 'TV', key: 'tv' },
    { href: '#/anime', label: 'Anime', key: 'anime' },
    { href: '#/daftar', label: 'Daftar', key: 'list' },
  ]

  return (
    <header className="site-header" data-stuck={stuck}>
      <a className="wordmark" href="#/" aria-label="Reelbase, ke perpustakaan">
        Reelbase <span>jellyfin</span>
      </a>
      <nav className="nav-links" aria-label="Navigasi utama">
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
            Cari judul di TMDb dan AniDB
          </label>
          <input
            id="search"
            type="search"
            value={query}
            placeholder="Cari film, serial, anime"
            onChange={(event) => setQuery(event.target.value)}
          />
        </form>
        <a className="chip-connect" href="#/hubungkan">
          <span className="dot" data-live={session.kind === 'jellyfin'} aria-hidden="true" />
          {session.kind === 'jellyfin' ? session.userName : 'Luring'}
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
  if (session.kind === 'offline') {
    return (
      <EmptyState
        title="Belum tersambung ke Jellyfin"
        body="Reelbase membaca katalog dari server Jellyfin. Sambungkan dulu, atau jalankan scripts/install.sh untuk menyiapkan server beserta akunnya."
        action={
          <div className="actions">
            <a className="btn btn-primary" href="#/hubungkan">
              Hubungkan Jellyfin
            </a>
          </div>
        }
      />
    )
  }

  if (items.length === 0) {
    return (
      <EmptyState
        title="Pustaka masih kosong"
        body="Server tersambung, tapi belum ada film atau serial di dalamnya. Taruh berkas di folder media lalu pindai ulang, atau jalankan scripts/seed.sh untuk mengisi tiga judul contoh dengan metadata dari TMDb dan AniDB."
        action={
          <div className="actions">
            {serverDashboardUrl(session) && (
              <a className="btn btn-primary" href={serverDashboardUrl(session)} target="_blank" rel="noreferrer">
                Buka pengaturan library Jellyfin
              </a>
            )}
            <a className="btn" href="#/">
              Cari judul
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

  const featuredItem =
    resume[0] ?? [...items].sort((a, b) => (b.ProductionYear ?? 0) - (a.ProductionYear ?? 0))[0]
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
          <strong>Perhatian</strong>
          <p>{configError}</p>
          <a className="link-more" href="#/hubungkan">
            Atur sambungan
          </a>
        </div>
      )}

      <section className="billboard" aria-label={`Sorotan: ${featured.name}`}>
        <div className="billboard-media">
          <Poster card={featured} session={session} kind="backdrop" width={1600} eager />
        </div>
        <div className="billboard-body">
          <p className="eyebrow">{featuredProgress > 0 ? 'Lanjut tonton' : 'Sorotan'}</p>
          <h1>{featured.name}</h1>
          <div className="meta-line">
            {[
              featuredItem.CommunityRating ? featuredItem.CommunityRating.toFixed(1) : '',
              featured.year ? String(featured.year) : '',
              featuredItem.Type === 'Series'
                ? episodeCount(featuredItem)
                  ? `${episodeCount(featuredItem)} episode`
                  : ''
                : runtime(featuredItem.RunTimeTicks),
              featuredItem.OfficialRating ?? '',
              ...(featured.genres?.slice(0, 2) ?? []),
            ]
              .filter(Boolean)
              .map((part, index) => (
                <span key={`${part}-${index}`} className={index === 0 ? 'rating' : undefined}>
                  {index > 0 && <span className="sep">· </span>}
                  {part}
                </span>
              ))}
          </div>
          <p className="overview">{featuredItem.Overview ?? 'Server belum punya sinopsis untuk judul ini.'}</p>
          <div className="actions">
            {play && (
              <a className="btn btn-primary" href={play} target="_blank" rel="noreferrer">
                {featuredProgress > 0 ? 'Lanjut tonton di Jellyfin' : 'Putar di Jellyfin'}
              </a>
            )}
            <a className="btn" href={`#/judul/${featuredItem.Id}`}>
              Lihat detail
            </a>
          </div>
        </div>
      </section>

      <Rail title="Lanjut tonton" count={resumeCards.length ? `${resumeCards.length} judul` : undefined} cards={resumeCards} {...railProps} />
      <Rail title="Film" count={`${films.length} judul`} cards={films} {...railProps} />
      <Rail title="Serial" count={`${series.length} judul`} cards={series} {...railProps} />
      <Rail title="Anime" count={`${anime.length} judul`} shape="poster" cards={anime} {...railProps} />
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
      setMessage('Pencarian butuh sambungan Jellyfin, karena katalog TMDb dan AniDB diambil lewat server itu.')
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
        title="Pencarian butuh server"
        body="Katalog film, serial, dan anime diambil lewat Jellyfin, yang sudah memegang kunci TMDb dan AniDB. Sambungkan dulu."
        action={
          <a className="btn btn-primary" href="#/hubungkan">
            Hubungkan Jellyfin
          </a>
        }
      />
    )
  }

  if (query.trim().length < 2) {
    return (
      <>
        <div className="page-head">
          <h1>Cari judul</h1>
        </div>
        <EmptyState
          title="Ketik minimal dua huruf di kolom kanan atas"
          body="Hasilnya datang dari TMDb untuk film dan serial, dan AniDB untuk anime. Setiap kartu membawa dua tanda: berkasnya ada di Jellyfin atau belum, dan sudah kamu tandai atau belum. Tekan penanda di kartu untuk menyimpannya ke Daftar."
        />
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
        <h1>Cari judul</h1>
      </div>

      <div className="filters" role="group" aria-label="Saring hasil">
        <button type="button" className="filter" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
          Semua <span className="tally">{counts.all}</span>
        </button>
        <button
          type="button"
          className="filter"
          aria-pressed={filter === 'available'}
          onClick={() => setFilter('available')}
        >
          <IconAvailable /> Tersedia <span className="tally">{counts.available}</span>
        </button>
        <button type="button" className="filter" aria-pressed={filter === 'missing'} onClick={() => setFilter('missing')}>
          <IconMissing /> Belum ada <span className="tally">{counts.missing}</span>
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
          title="Pencarian gagal"
          body={`${message} Coba lagi sebentar, atau periksa sambungan ke Jellyfin.`}
          action={
            <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
              Coba lagi
            </button>
          }
        />
      )}

      {state === 'ready' && visible.length === 0 && (
        <EmptyState
          title={cards.length === 0 ? `Tidak ada hasil untuk “${query.trim()}”` : 'Tidak ada di filter ini'}
          body={
            cards.length === 0
              ? 'Coba kata yang lebih pendek, atau ejaan judul dalam bahasa aslinya.'
              : 'Lepas filter untuk melihat semua hasil.'
          }
          action={
            cards.length > 0 ? (
              <button type="button" className="btn" onClick={() => setFilter('all')}>
                Tampilkan semua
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

  const label = kind === 'film' ? 'Film' : kind === 'tv' ? 'TV' : 'Anime'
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

      <div className="filters" role="group" aria-label="Saring">
        <button type="button" className="filter" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
          Semua <span className="tally">{counts.all}</span>
        </button>
        <button
          type="button"
          className="filter"
          aria-pressed={filter === 'available'}
          onClick={() => setFilter('available')}
        >
          <IconAvailable /> Tersedia <span className="tally">{counts.available}</span>
        </button>
        <button type="button" className="filter" aria-pressed={filter === 'missing'} onClick={() => setFilter('missing')}>
          <IconMissing /> Belum ada <span className="tally">{counts.missing}</span>
        </button>
      </div>

      {counts.all === 0 ? (
        <EmptyState
          title={`Belum ada ${label.toLowerCase()} sama sekali`}
          body="Cari judulnya di kolom kanan atas, lalu tekan penanda di kartunya. Yang belum ada berkasnya tetap muncul di sini sebagai mosaik kecil, jadi kamu tahu apa yang perlu diunduh."
          action={
            <a className="btn btn-primary" href="#/">
              Buka pencarian
            </a>
          }
        />
      ) : (
        <>
          {showOnDisk && onDisk.length > 0 && (
            <section className="shelf" aria-label={`${label} yang ada di Jellyfin`}>
              <div className="shelf-head">
                <h2>Ada di Jellyfin</h2>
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
            <section className="shelf" aria-label="Di Daftar, berkasnya belum ada">
              <div className="shelf-head">
                <h2>Di Daftar, belum ada</h2>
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
              title={filter === 'available' ? 'Tidak ada yang tersedia' : 'Tidak ada yang menunggu'}
              body={
                filter === 'available'
                  ? 'Semua judul di halaman ini berkasnya belum ada di Jellyfin.'
                  : 'Tidak ada judul di Daftar yang belum punya berkas.'
              }
              action={
                <button type="button" className="btn" onClick={() => setFilter('all')}>
                  Tampilkan semua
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
          <h1>Daftar</h1>
        </div>
        <EmptyState
          title="Belum ada yang ditandai"
          body="Ketik judul di kolom pencarian kanan atas, lalu tekan penanda di kartunya. Judul yang belum ada berkasnya tetap tersimpan di sini, jadi ini juga daftar belanja."
          action={
            <a className="btn btn-primary" href="#/">
              Buka pencarian
            </a>
          }
        />
      </>
    )
  }

  return (
    <>
      <div className="page-head">
        <h1>Daftar</h1>
      </div>
      {buckets.map((status) => {
        const list = unique.filter((entry) => entry.status === status)
        if (list.length === 0) return null
        return (
          <section key={status} className="shelf" aria-label={STATUS_LABEL[status]}>
            <div className="shelf-head">
              <h2>{STATUS_LABEL[status]}</h2>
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
        title="Judul tidak ditemukan"
        body="Judul ini tidak ada di pustaka yang sedang dimuat. Kembali ke perpustakaan dan pilih judul lain."
        action={
          <a className="btn btn-primary" href="#/">
            Kembali ke perpustakaan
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
            {isAnime(item) ? 'Anime' : isSeries ? 'Serial' : 'Film'}
            <span className="eyebrow-state">
              <IconAvailable /> Ada di Jellyfin
            </span>
          </p>
          <h1>{item.Name}</h1>
          <div className="meta-line">
            {[
              item.CommunityRating ? item.CommunityRating.toFixed(1) : '',
              item.ProductionYear ? String(item.ProductionYear) : '',
              isSeries
                ? episodeCount(item)
                  ? `${episodeCount(item)} episode`
                  : ''
                : runtime(item.RunTimeTicks),
              item.OfficialRating ?? '',
              item.Studios?.[0]?.Name ?? '',
              ...(item.Genres ?? []),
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
          <p className="overview">{item.Overview ?? 'Server belum punya sinopsis untuk judul ini.'}</p>
          <div className="actions">
            {play && (
              <a
                className="btn btn-primary"
                href={play}
                target="_blank"
                rel="noreferrer"
                aria-label={`Putar ${item.Name} di Jellyfin`}
              >
                <IconPlay />
                {progressOf(item) > 0 ? 'Lanjut tonton' : 'Putar'}
              </a>
            )}
            <button
              type="button"
              className="btn"
              aria-pressed={Boolean(item.UserData?.IsFavorite)}
              onClick={() => void onFavorite(item, !item.UserData?.IsFavorite)}
              aria-label={
                item.UserData?.IsFavorite
                  ? `Hapus ${item.Name} dari favorit Jellyfin`
                  : `Simpan ${item.Name} ke favorit Jellyfin`
              }
              title="Favorit Jellyfin, bukan Daftar di sini"
            >
              {item.UserData?.IsFavorite ? <IconTracked /> : <IconUntracked />}
              Favorit
            </button>
          </div>
          <div className="status-field">
            <span className="status-label">Di Daftar</span>
            <StatusCycle value={tracked} onChange={(next) => onStatus(card, next)} />
          </div>
        </div>
      </section>

      <TrailerBlock session={session} providerIds={item.ProviderIds} type={card.type} name={item.Name} />

      {actors.length > 0 && (
        <section className="section" aria-label="Pemain">
          <div className="section-head">
            <h2>Pemain</h2>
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
          <div className="seasons" role="tablist" aria-label="Musim">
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
                  Musim {n} <span className="season-count">{total}</span>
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
            <EmptyState title="Daftar episode gagal dimuat" body={`Server menolak permintaan episode: ${error}`} />
          )}
          {state === 'ready' && seasonEpisodes.length === 0 && (
            <EmptyState
              title="Musim ini kosong"
              body="Server tidak mengembalikan episode untuk musim ini. Cek apakah berkas episodenya sudah dipindai di Jellyfin."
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
                    <h3 className="ep-title">{episode.Name}</h3>
                    <p className="ep-overview">{episode.Overview ?? 'Belum ada sinopsis episode.'}</p>
                  </div>
                  <div className="ep-side">
                    {playUrl(session, episode) && (
                      <a
                        className="ep-play"
                        href={playUrl(session, episode)}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Putar ${epCode(episode)} ${episode.Name} di Jellyfin`}
                        title="Putar di Jellyfin"
                      >
                        <IconPlay />
                      </a>
                    )}
                    <span>{runtime(episode.RunTimeTicks)}</span>
                    <button
                      type="button"
                      className="ep-watched"
                      aria-pressed={episode.UserData?.Played === true}
                      aria-label={`Tandai ${epCode(episode)} ${episode.Name} ${
                        episode.UserData?.Played ? 'belum ditonton' : 'sudah ditonton'
                      }`}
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
    <section className="section" aria-label="Trailer">
      <div className="section-head">
        <h2>Trailer</h2>
        <span className="count">{trailer.name}</span>
      </div>
      {playing ? (
        <div className="trailer-frame">
          <iframe
            src={trailer.url}
            title={`Trailer ${name}`}
            width={960}
            height={540}
            allow="accelerometer; encrypted-media; picture-in-picture"
            allowFullScreen
            loading="lazy"
          />
        </div>
      ) : (
        <button type="button" className="btn" onClick={() => setPlaying(true)}>
          Putar trailer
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
    return <EmptyState title="Gagal memuat data judul" body={`Server menjawab dengan galat: ${error}`} />
  }

  if (state === 'missing' || !entry) {
    return (
      <EmptyState
        title="Data judul tidak tersedia lagi"
        body="Halaman ini butuh nama judul di alamatnya. Cari ulang judulnya di kolom pencarian kanan atas, lalu buka dari hasilnya."
        action={
          <a className="btn btn-primary" href="#/">
            Buka pencarian
          </a>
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
            {entry.anime ? 'Anime' : entry.type === 'Series' ? 'Serial' : 'Film'} · {entry.source}
            <span className="eyebrow-state" data-state={entry.availability}>
              {entry.availability === 'available' ? <IconAvailable /> : <IconMissing />}
              {entry.availability === 'available' ? 'Ada di Jellyfin' : 'Belum ada di Jellyfin'}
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
          <p className="overview">{entry.overview ?? 'Sumber katalog tidak menyertakan sinopsis untuk judul ini.'}</p>
          <div className="actions">
            <a className="btn" href="#/">
              Kembali ke pencarian
            </a>
          </div>
          <div className="status-field">
            <span className="status-label">Di Daftar</span>
            <StatusCycle value={tracked} onChange={(next) => onStatus(card, next)} />
          </div>
          <p className="hint">
            Berkasnya belum ada di Jellyfin. Taruh berkas di folder media lalu pindai ulang library, dan judul ini
            akan muncul di Perpustakaan dengan poster serta sinopsis yang sama.
          </p>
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
      setError(
        'Alamat relatif hanya untuk membaca katalog lewat proxy. Isi alamat lengkap (mis. http://100.x.x.x:8096) supaya tombol putar bisa membuka Jellyfin, atau jalankan scripts/install.sh.',
      )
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
      setError(`Tidak bisa masuk ke ${address}: ${detail}. Periksa alamat, nama pengguna, dan kata sandi.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Hubungkan Jellyfin</h1>
        <p>
          {session.kind === 'jellyfin'
            ? `Sedang terhubung ke ${session.base} sebagai ${session.userName}. Halaman ini hanya perlu dibuka kalau mau mengganti server atau akun.`
            : 'Reelbase membaca katalog dari Jellyfin dan memutar lewat Jellyfin. Tidak ada pemutar kedua di sini.'}
        </p>
      </div>
      <div className="panel" style={{ marginTop: 22 }}>
        <form onSubmit={submit}>
          {error && <p className="form-error">{error}</p>}
          <label className="field">
            <span>Alamat server</span>
            <input
              type="text"
              inputMode="url"
              value={base}
              onChange={(event) => setBase(event.target.value)}
              required
              spellCheck={false}
              placeholder="http://localhost:8096 atau /jellyfin"
            />
            <small>
              URL penuh, atau path yang diteruskan dev server seperti <code>/jellyfin</code>. Tanpa garis miring di
              akhir.
            </small>
          </label>

          <div className="status-row" role="group" aria-label="Cara masuk" style={{ marginBottom: 16 }}>
            <button type="button" className="btn" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>
              Nama pengguna
            </button>
            <button type="button" className="btn" aria-pressed={mode === 'key'} onClick={() => setMode('key')}>
              API key
            </button>
          </div>

          {mode === 'login' ? (
            <>
              <label className="field">
                <span>Nama pengguna</span>
                <input
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="username"
                  required
                />
              </label>
              <label className="field">
                <span>Kata sandi</span>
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
              <span>API key</span>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                required
                spellCheck={false}
              />
              <small>Buat di Dasbor Jellyfin, bagian Kunci API.</small>
            </label>
          )}

          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Menghubungkan…' : 'Hubungkan'}
            </button>
            {session.kind !== 'jellyfin' && (
              <button type="button" className="btn" onClick={onOffline}>
                Tetap luring
              </button>
            )}
          </div>
        </form>
        {session.kind === 'jellyfin' && (
          <div className="actions" style={{ marginTop: 14 }}>
            <button type="button" className="btn" onClick={onOffline}>
              Putuskan sambungan
            </button>
          </div>
        )}
        <p className="hint">
          Script install menaruh akun Jellyfin di <code>reelbase.config.json</code>, jadi app masuk sendiri tanpa
          form ini. Tambahkan <code>tmdbApiKey</code> di berkas itu untuk mengaktifkan trailer.
        </p>
      </div>
    </>
  )
}
