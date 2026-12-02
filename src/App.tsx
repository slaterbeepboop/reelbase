import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Item, Session } from './types'
import { SAMPLE_ITEMS, sampleEpisodes } from './sample'
import { imageUrl } from './jellyfin'
import {
  connectWithKey,
  fetchEpisodes,
  fetchLibrary,
  fetchResume,
  login,
  serverDashboardUrl,
  setFavorite,
  setPlayed,
} from './jellyfin'
import {
  Art,
  Card,
  EmptyState,
  Grid,
  Rail,
  RailSkeleton,
  epCode,
  episodeCount,
  isAnime,
  progressOf,
  runtime,
} from './components'
import {
  clearSession,
  configIgnored,
  readRawSession,
  readTrack,
  saveSession,
  setConfigIgnored,
  writeTrack,
  type TrackStatus,
} from './store'
import { loadServerConfig } from './config'
import { PlayButton } from './PlayButton'

type Route =
  | { view: 'home' }
  | { view: 'browse'; kind: 'film' | 'serial' | 'anime' }
  | { view: 'title'; id: string }
  | { view: 'list' }
  | { view: 'connect' }
  | { view: 'search'; q: string }

const parseHash = (): Route => {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?')
  if (path === 'film' || path === 'serial' || path === 'anime') return { view: 'browse', kind: path }
  if (path.startsWith('judul/')) return { view: 'title', id: decodeURIComponent(path.slice(6)) }
  if (path === 'daftar') return { view: 'list' }
  if (path === 'hubungkan') return { view: 'connect' }
  if (path === 'cari') return { view: 'search', q: new URLSearchParams(qs ?? '').get('q') ?? '' }
  return { view: 'home' }
}

const go = (hash: string) => {
  location.hash = hash
}

const initialSession = (): Session => {
  const saved = readRawSession<Session>()
  if (saved?.kind === 'jellyfin' && saved.token) {
    return { ...saved, publicUrl: saved.publicUrl || saved.base }
  }
  return { kind: 'sample' }
}

const kindLabel = (kind: Route & { view: 'browse' }) =>
  kind.kind === 'film' ? 'Film' : kind.kind === 'serial' ? 'Serial' : 'Anime'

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
  const [track, setTrack] = useState<Record<string, TrackStatus>>(readTrack)
  const [query, setQuery] = useState('')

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
        const next = await login(config.baseUrl, config.username, config.password, config.publicUrl)
        if (cancelled) return
        setConfigIgnored(false)
        saveSession(next)
        setSession(next)
      } catch (err) {
        if (cancelled) return
        setConfigError(
          `Server di ${config.publicUrl ?? config.baseUrl} tidak bisa dipakai otomatis (${(err as Error).message}). Cek apakah Jellyfin hidup, atau hubungkan ulang manual.`,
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
    const onHash = () => {
      setRoute(parseHash())
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoad('loading')
    setError('')
    if (session.kind === 'sample') {
      setItems(SAMPLE_ITEMS)
      setResume(SAMPLE_ITEMS.filter((i) => progressOf(i) > 0))
      setLoad('ready')
      return
    }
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

  useEffect(() => {
    document.documentElement.style.setProperty('--accent', 'var(--film)')
  }, [route])

  const patchItem = useCallback((id: string, patch: (item: Item) => Item) => {
    setItems((prev) => prev.map((item) => (item.Id === id ? patch(item) : item)))
    setResume((prev) => prev.map((item) => (item.Id === id ? patch(item) : item)))
  }, [])

  const remember = useCallback((id: string, status: TrackStatus) => {
    setTrack((prev) => {
      const next = { ...prev, [id]: status }
      writeTrack(next)
      return next
    })
  }, [])

  const onToggleFavorite = useCallback(
    async (item: Item) => {
      const next = !item.UserData?.IsFavorite
      patchItem(item.Id, (i) => ({ ...i, UserData: { ...i.UserData, IsFavorite: next } }))
      if (session.kind === 'jellyfin') {
        try {
          await setFavorite(session, item.Id, next)
        } catch {
          patchItem(item.Id, (i) => ({ ...i, UserData: { ...i.UserData, IsFavorite: !next } }))
        }
      }
    },
    [patchItem, session],
  )

  const busy = booting || load === 'loading'
  const byId = useMemo(() => new Map(items.map((i) => [i.Id, i])), [items])
  const films = useMemo(() => items.filter((i) => i.Type === 'Movie' && !isAnime(i)), [items])
  const series = useMemo(() => items.filter((i) => i.Type === 'Series' && !isAnime(i)), [items])
  const anime = useMemo(() => items.filter(isAnime), [items])

  const genres = useMemo(() => {
    const counts = new Map<string, number>()
    items.forEach((item) =>
      item.Genres?.filter((g) => g !== 'Anime').forEach((g) => counts.set(g, (counts.get(g) ?? 0) + 1)),
    )
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g)
  }, [items])

  const genreRails = useMemo(
    () =>
      genres.slice(0, 3).map((genre) => ({
        genre,
        items: items.filter((i) => i.Genres?.includes(genre)),
      })),
    [genres, items],
  )

  const activeNav = route.view === 'browse' ? route.kind : route.view === 'home' ? 'home' : ''

  return (
    <>
      <Header
        session={session}
        active={activeNav}
        query={query}
        onQuery={setQuery}
        onSubmitSearch={(q) => go(q ? `#/cari?q=${encodeURIComponent(q)}` : '#/cari')}
      />

      <main className="page" id="main">
        {busy && route.view === 'home' && (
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
            body={`Panggilan ke ${session.kind === 'jellyfin' ? session.base : 'server'} gagal: ${error}`}
            action={
              <div className="actions">
                <button type="button" className="btn btn-primary" onClick={() => setSession({ ...session })}>
                  Coba lagi
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    clearSession()
                    setSession({ kind: 'sample' })
                    go('#/')
                  }}
                >
                  Pakai mode contoh
                </button>
              </div>
            }
          />
        )}

        {!busy && load === 'ready' && route.view === 'home' && (
          <Home
            items={items}
            resume={resume}
            films={films}
            series={series}
            anime={anime}
            genreRails={genreRails}
            session={session}
            configError={configError}
            onOpen={(item) => go(`#/judul/${item.Id}`)}
          />
        )}

        {!busy && load === 'ready' && route.view === 'browse' && (
          <Browse
            kind={route.kind}
            title={kindLabel(route as Extract<Route, { view: 'browse' }>)}
            items={route.kind === 'film' ? films : route.kind === 'serial' ? series : anime}
            session={session}
            genres={genres}
            onOpen={(item) => go(`#/judul/${item.Id}`)}
          />
        )}

        {!busy && load === 'ready' && route.view === 'title' && (
          <TitlePage
            item={byId.get(route.id)}
            session={session}
            onFavorite={onToggleFavorite}
            track={track[route.id]}
            onTrack={remember}
            onBack={() => history.back()}
            onEpisodeWatched={async (ep, watched) => {
              if (session.kind === 'jellyfin') await setPlayed(session, ep.Id, watched)
            }}
          />
        )}

        {!busy && load === 'ready' && route.view === 'list' && (
          <Tracker
            track={track}
            byId={byId}
            session={session}
            onOpen={(item) => go(`#/judul/${item.Id}`)}
            onBrowse={() => go('#/film')}
          />
        )}

        {!busy && load === 'ready' && route.view === 'search' && (
          <Search
            q={route.q}
            items={items}
            session={session}
            onOpen={(item) => go(`#/judul/${item.Id}`)}
            onSubmit={(q) => go(q ? `#/cari?q=${encodeURIComponent(q)}` : '#/cari')}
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
            onSample={() => {
              clearSession()
              setConfigIgnored(true)
              setSession({ kind: 'sample' })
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
  query,
  onQuery,
  onSubmitSearch,
}: {
  session: Session
  active: string
  query: string
  onQuery: (value: string) => void
  onSubmitSearch: (q: string) => void
}) {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const links = [
    { href: '#/', label: 'Beranda', key: 'home' },
    { href: '#/film', label: 'Film', key: 'film' },
    { href: '#/serial', label: 'Serial', key: 'serial' },
    { href: '#/anime', label: 'Anime', key: 'anime' },
    { href: '#/daftar', label: 'Daftar', key: 'list' },
  ]

  return (
    <header className="site-header" data-stuck={stuck}>
      <a className="wordmark" href="#/" aria-label="Reelbase, ke beranda">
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
            Cari judul
          </label>
          <input
            id="search"
            type="search"
            value={query}
            placeholder="Cari judul"
            onChange={(event) => onQuery(event.target.value)}
          />
        </form>
        <a className="chip-connect" href="#/hubungkan">
          <span className="dot" data-live={session.kind === 'jellyfin'} aria-hidden="true" />
          {session.kind === 'jellyfin' ? session.userName : 'Mode contoh'}
        </a>
      </div>
    </header>
  )
}

function Home({
  items,
  resume,
  films,
  series,
  anime,
  genreRails,
  session,
  configError,
  onOpen,
}: {
  items: Item[]
  resume: Item[]
  films: Item[]
  series: Item[]
  anime: Item[]
  genreRails: { genre: string; items: Item[] }[]
  session: Session
  configError: string
  onOpen: (item: Item) => void
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        title="Pustaka masih kosong"
        body="Server Jellyfin tersambung, tapi belum ada film atau serial di dalamnya. Tambahkan folder media ke satu library di Jellyfin, lalu muat ulang halaman ini."
        action={
          serverDashboardUrl(session) ? (
            <a className="btn btn-primary" href={serverDashboardUrl(session)} target="_blank" rel="noreferrer">
              Buka pengaturan library Jellyfin
            </a>
          ) : undefined
        }
      />
    )
  }

  const featured = resume[0] ?? items.find((i) => i.Type === 'Series') ?? items[0]
  const featuredProgress = progressOf(featured)

  return (
    <>
      {session.kind === 'sample' && (
        <div className="notice">
          <strong>Mode contoh</strong>
          <p>
            {configError ||
              'Judul, sinopsis, dan gambar di halaman ini fiktif, dipakai untuk pratinjau tata letak. Hubungkan Jellyfin untuk melihat pustaka asli.'}
          </p>
          <a className="link-more" href="#/hubungkan">
            {configError ? 'Atur sambungan' : 'Hubungkan Jellyfin'}
          </a>
        </div>
      )}

      <section
        className="billboard"
        data-flat={!imageUrl(featured, session, 'backdrop', 1600) && !imageUrl(featured, session, 'primary', 1600)}
        aria-label={`Sorotan: ${featured.Name}`}
      >
        {!imageUrl(featured, session, 'backdrop', 1600) && !imageUrl(featured, session, 'primary', 1600) ? null : (
          <div className="billboard-media">
            <Art item={featured} session={session} kind="backdrop" width={1600} eager backdropFallback />
          </div>
        )}
        <div className="billboard-body">
          <p className="eyebrow">
            {featuredProgress > 0 ? 'Lanjut tonton' : isAnime(featured) ? 'Anime pilihan' : 'Sorotan'}
          </p>
          <h1>{featured.Name}</h1>
          <div className="meta-line">
            {[
              featured.CommunityRating ? featured.CommunityRating.toFixed(1) : '',
              featured.ProductionYear ? String(featured.ProductionYear) : '',
              featured.Type === 'Series'
                ? episodeCount(featured)
                  ? `${episodeCount(featured)} episode`
                  : ''
                : runtime(featured.RunTimeTicks),
              featured.OfficialRating ?? '',
              ...(featured.Genres?.slice(0, 2) ?? []),
            ]
              .filter(Boolean)
              .map((part, index) => (
                <span key={`${part}-${index}`} className={index === 0 ? 'rating' : undefined}>
                  {index > 0 && <span className="sep">· </span>}
                  {part}
                </span>
              ))}
          </div>
          <p className="overview">{featured.Overview ?? 'Belum ada sinopsis di server.'}</p>
          <div className="actions">
            <PlayButton
              item={featured}
              session={session}
              label={featuredProgress > 0 ? 'Lanjut tonton di Jellyfin' : 'Putar di Jellyfin'}
            />
            <button type="button" className="btn" onClick={() => onOpen(featured)}>
              Lihat detail
            </button>
          </div>
        </div>
      </section>

      <Rail
        title="Lanjut tonton"
        count={resume.length ? `${resume.length} judul` : undefined}
        items={resume}
        session={session}
        onOpen={onOpen}
      />
      <Rail title="Film" count={`${films.length} judul`} items={films.slice(0, 14)} session={session} onOpen={onOpen} />
      <Rail
        title="Serial"
        count={`${series.length} judul`}
        items={series.slice(0, 14)}
        session={session}
        onOpen={onOpen}
      />
      <Rail
        title="Anime"
        count={`${anime.length} judul`}
        shape="poster"
        items={anime}
        session={session}
        onOpen={onOpen}
      />
      {genreRails.map((rail) => (
        <Rail key={rail.genre} title={rail.genre} items={rail.items} session={session} onOpen={onOpen} />
      ))}
    </>
  )
}

function Browse({
  kind,
  title,
  items,
  session,
  genres,
  onOpen,
}: {
  kind: 'film' | 'serial' | 'anime'
  title: string
  items: Item[]
  session: Session
  genres: string[]
  onOpen: (item: Item) => void
}) {
  const [genre, setGenre] = useState('')
  const [sort, setSort] = useState<'judul' | 'tahun' | 'rating'>('judul')

  const visible = useMemo(() => {
    const filtered = genre ? items.filter((i) => i.Genres?.includes(genre)) : items
    const sorted = [...filtered]
    if (sort === 'tahun') sorted.sort((a, b) => (b.ProductionYear ?? 0) - (a.ProductionYear ?? 0))
    else if (sort === 'rating') sorted.sort((a, b) => (b.CommunityRating ?? 0) - (a.CommunityRating ?? 0))
    else sorted.sort((a, b) => a.Name.localeCompare(b.Name))
    return sorted
  }, [genre, items, sort])

  const intro =
    kind === 'anime'
      ? 'Serial dan film animasi Jepang. Detail judul memakai susunan musim dan episode, sama seperti data Shoko di plugin Shokofin.'
      : kind === 'film'
        ? 'Semua film di pustaka Jellyfin kamu, urut sesuai pilihanmu.'
        : 'Semua serial di pustaka Jellyfin kamu. Buka judulnya untuk melihat daftar musim dan episode.'

  return (
    <>
      <div className="page-head">
        <h1>{title}</h1>
        <p>{intro}</p>
      </div>
      <div className="filters">
        <button
          type="button"
          className="filter"
          aria-pressed={genre === ''}
          onClick={() => setGenre('')}
        >
          Semua
        </button>
        {genres.slice(0, 8).map((g) => (
          <button
            key={g}
            type="button"
            className="filter"
            aria-pressed={genre === g}
            onClick={() => setGenre(g)}
          >
            {g}
          </button>
        ))}
        <label className="sr-only" htmlFor="sort">
          Urutkan
        </label>
        <select id="sort" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
          <option value="judul">Urut: judul</option>
          <option value="tahun">Urut: tahun terbaru</option>
          <option value="rating">Urut: rating tertinggi</option>
        </select>
      </div>
      {visible.length === 0 ? (
        <EmptyState
          title="Tidak ada judul di filter ini"
          body="Coba pilih genre lain, atau kosongkan filter untuk melihat seluruh koleksi."
          action={
            <button type="button" className="btn" onClick={() => setGenre('')}>
              Tampilkan semua
            </button>
          }
        />
      ) : (
        <Grid items={visible} session={session} onOpen={onOpen} />
      )}
    </>
  )
}

function TitlePage({
  item,
  session,
  onFavorite,
  track,
  onTrack,
  onBack,
  onEpisodeWatched,
}: {
  item?: Item
  session: Session
  onFavorite: (item: Item) => void
  track?: TrackStatus
  onTrack: (id: string, status: TrackStatus) => void
  onBack: () => void
  onEpisodeWatched: (episode: Item, watched: boolean) => Promise<void>
}) {
  const [episodes, setEpisodes] = useState<Item[]>([])
  const [season, setSeason] = useState(1)
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'ready'>('idle')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!item || item.Type !== 'Series') return
    let cancelled = false
    setState('loading')
    const load = async () => {
      try {
        const list =
          session.kind === 'jellyfin' ? await fetchEpisodes(session, item.Id) : sampleEpisodes(item.Id)
        if (cancelled) return
        setEpisodes(list)
        const firstSeason = list[0]?.ParentIndexNumber ?? 1
        setSeason(firstSeason)
        setState('ready')
      } catch (err) {
        if (cancelled) return
        setError((err as Error).message)
        setState('error')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [item, session])

  if (!item) {
    return (
      <EmptyState
        title="Judul tidak ditemukan"
        body="Judul ini tidak ada di pustaka yang sedang dimuat. Kembali ke daftar dan pilih judul lain."
        action={
          <button type="button" className="btn btn-primary" onClick={onBack}>
            Kembali
          </button>
        }
      />
    )
  }

  const seasons = [...new Set(episodes.map((e) => e.ParentIndexNumber ?? 1))].sort((a, b) => a - b)
  const seasonEpisodes = episodes.filter((e) => (e.ParentIndexNumber ?? 1) === season)
  const isSeries = item.Type === 'Series'

  const toggleWatched = async (episode: Item) => {
    const next = !episode.UserData?.Played
    setEpisodes((prev) =>
      prev.map((e) => (e.Id === episode.Id ? { ...e, UserData: { ...e.UserData, Played: next } } : e)),
    )
    try {
      await onEpisodeWatched(episode, next)
    } catch {
      setEpisodes((prev) =>
        prev.map((e) => (e.Id === episode.Id ? { ...e, UserData: { ...e.UserData, Played: !next } } : e)),
      )
    }
  }

  return (
    <>
      <section className="detail-hero">
        <div className="detail-bg">
          <Art item={item} session={session} kind="backdrop" width={1600} eager backdropFallback />
        </div>
        <div className="detail-poster">
          <Art item={item} session={session} kind="primary" width={480} eager />
        </div>
        <div>
          <p className="eyebrow">{isAnime(item) ? 'Anime' : isSeries ? 'Serial' : 'Film'}</p>
          <h1>{item.Name}</h1>
          <div className="meta-line">
            {item.CommunityRating ? <span className="rating">{item.CommunityRating.toFixed(1)}</span> : null}
            {item.ProductionYear ? <span>{item.ProductionYear}</span> : null}
            <span>
              {isSeries
                ? `${episodeCount(item) ?? episodes.length} episode`
                : runtime(item.RunTimeTicks)}
            </span>
            {item.OfficialRating ? <span>{item.OfficialRating}</span> : null}
            {item.Studios?.[0]?.Name ? <span>{item.Studios[0].Name}</span> : null}
            {item.Genres?.length ? <span className="sep">· {item.Genres.join(' · ')}</span> : null}
          </div>
          <p className="overview">{item.Overview ?? 'Server belum punya sinopsis untuk judul ini.'}</p>
          <div className="actions">
            <PlayButton
              item={item}
              session={session}
              label={progressOf(item) > 0 ? 'Lanjut tonton di Jellyfin' : 'Putar di Jellyfin'}
            />
            <button
              type="button"
              className="btn"
              aria-pressed={Boolean(item.UserData?.IsFavorite)}
              onClick={() => onFavorite(item)}
            >
              {item.UserData?.IsFavorite ? 'Tersimpan' : 'Simpan'}
            </button>
          </div>
          <div className="status-row" role="group" aria-label="Status tonton">
            {(
              [
                ['watching', 'Sedang ditonton'],
                ['later', 'Tonton nanti'],
                ['done', 'Selesai'],
              ] as [TrackStatus, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="btn"
                aria-pressed={track === key}
                onClick={() => onTrack(item.Id, key)}
              >
                {label}
              </button>
            ))}
          </div>
          {session.kind === 'sample' && (
            <p className="hint">
              Mode contoh belum tersambung ke server, jadi tombol putar mengarah ke halaman hubungkan. Status tonton
              tetap tersimpan di browser ini.
            </p>
          )}
        </div>
      </section>

      {isSeries && (
        <>
          <div className="seasons" role="tablist" aria-label="Musim">
            {seasons.map((n) => (
              <button
                key={n}
                type="button"
                role="tab"
                className="season-tab"
                aria-selected={season === n}
                onClick={() => setSeason(n)}
              >
                Musim {n}
              </button>
            ))}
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
              title="Daftar episode gagal dimuat"
              body={`Server menolak permintaan episode: ${error}`}
              action={
                <button type="button" className="btn" onClick={() => setState('idle')}>
                  Muat ulang
                </button>
              }
            />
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
                    <Art item={episode} session={session} kind="primary" width={320} />
                  </div>
                  <div className="ep-body">
                    <span className="ep-code mono">{epCode(episode)}</span>
                    <h3 className="ep-title">{episode.Name}</h3>
                    <p className="ep-overview">{episode.Overview ?? 'Belum ada sinopsis episode.'}</p>
                  </div>
                  <div className="ep-side">
                    <span>{runtime(episode.RunTimeTicks)}</span>
                    <button
                      type="button"
                      className="ep-watched"
                      aria-pressed={episode.UserData?.Played === true}
                      aria-label={
                        episode.UserData?.Played
                          ? `Tandai ${epCode(episode)} ${episode.Name} belum ditonton`
                          : `Tandai ${epCode(episode)} ${episode.Name} sudah ditonton`
                      }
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

function Tracker({
  track,
  byId,
  session,
  onOpen,
  onBrowse,
}: {
  track: Record<string, TrackStatus>
  byId: Map<string, Item>
  session: Session
  onOpen: (item: Item) => void
  onBrowse: () => void
}) {
  const buckets: [TrackStatus, string, string][] = [
    ['watching', 'Sedang ditonton', 'Judul yang kamu tandai sedang berjalan.'],
    ['later', 'Tonton nanti', 'Antrean yang belum kamu mulai.'],
    ['done', 'Selesai', 'Judul yang sudah kamu tandai tamat.'],
  ]
  const entries = Object.entries(track)
    .map(([id, status]) => ({ item: byId.get(id), status }))
    .filter((entry): entry is { item: Item; status: TrackStatus } => Boolean(entry.item))

  return (
    <>
      <div className="page-head">
        <h1>Daftar saya</h1>
        <p>
          Status yang kamu pilih di halaman judul. Tersimpan di browser ini; status tonton dan favorit di server
          tetap diurus Jellyfin.
        </p>
      </div>
      {entries.length === 0 && (
        <EmptyState
          title="Belum ada judul di daftar"
          body="Buka satu judul, lalu pilih Sedang ditonton, Tonton nanti, atau Selesai. Daftar ini akan mengumpulkannya."
          action={
            <button type="button" className="btn btn-primary" onClick={onBrowse}>
              Lihat daftar film
            </button>
          }
        />
      )}
      {buckets.map(([key, title, blurb]) => {
        const list = entries.filter((e) => e.status === key).map((e) => e.item)
        if (list.length === 0) return null
        return (
          <section key={key} className="bucket" aria-label={title}>
            <div className="bucket-head">
              <h2>{title}</h2>
              <span className="count">{list.length} judul</span>
            </div>
            <p className="empty-inline" style={{ marginTop: -6, marginBottom: 12 }}>
              {blurb}
            </p>
            <div className="rail" data-shape="poster">
              {list.map((item) => (
                <Card key={item.Id} item={item} session={session} shape="poster" onOpen={onOpen} />
              ))}
            </div>
          </section>
        )
      })}
    </>
  )
}

function Search({
  q,
  items,
  session,
  onOpen,
  onSubmit,
}: {
  q: string
  items: Item[]
  session: Session
  onOpen: (item: Item) => void
  onSubmit: (q: string) => void
}) {
  const [value, setValue] = useState(q)
  useEffect(() => setValue(q), [q])
  const results = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return []
    return items.filter(
      (item) =>
        item.Name.toLowerCase().includes(needle) ||
        item.Genres?.some((g) => g.toLowerCase().includes(needle)) ||
        item.SeriesName?.toLowerCase().includes(needle),
    )
  }, [items, q])

  return (
    <>
      <div className="page-head">
        <h1>Pencarian</h1>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit(value.trim())
          }}
          style={{ display: 'flex', gap: 8, marginTop: 16, maxWidth: 480 }}
        >
          <label className="sr-only" htmlFor="search-page">
            Cari judul
          </label>
          <input
            id="search-page"
            type="search"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="Judul, genre, atau nama serial"
            style={{
              flex: 1,
              height: 42,
              padding: '0 12px',
              borderRadius: 6,
              border: '1px solid var(--line)',
              background: 'var(--ink-1)',
              color: 'var(--text)',
              font: '14px var(--font)',
            }}
          />
          <button type="submit" className="btn btn-primary">
            Cari
          </button>
        </form>
      </div>
      {q.trim() === '' ? (
        <EmptyState
          title="Ketik sesuatu untuk mulai"
          body="Pencarian mencocokkan judul, genre, dan nama serial dari pustaka yang sedang dimuat."
        />
      ) : results.length === 0 ? (
        <EmptyState
          title={`Tidak ada hasil untuk "${q}"`}
          body="Coba kata yang lebih pendek, atau periksa ejaan judulnya."
        />
      ) : (
        <>
          <div className="section-head" style={{ margin: '24px var(--gutter) 0' }}>
            <h2>{results.length} hasil</h2>
            <span className="count">untuk “{q}”</span>
          </div>
          <Grid items={results} session={session} onOpen={onOpen} />
        </>
      )}
    </>
  )
}

function Connect({
  session,
  configuredPublicUrl,
  onDone,
  onSample,
}: {
  session: Session
  configuredPublicUrl: string
  onDone: (session: Session) => void
  onSample: () => void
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
            ? `Sedang terhubung ke ${session.base} sebagai ${session.userName}. Sambungan ini biasanya sudah diatur script install, jadi halaman ini hanya perlu dibuka kalau mau mengganti server atau akun.`
            : 'Reelbase hanya membaca katalog. Pemutaran tetap dibuka di antarmuka Jellyfin milikmu, jadi tidak ada transcoding atau pemutar kedua yang berjalan di sini.'}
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
            <button
              type="button"
              className="btn"
              aria-pressed={mode === 'login'}
              onClick={() => setMode('login')}
            >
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
              <button type="button" className="btn" onClick={onSample}>
                Pakai mode contoh
              </button>
            )}
          </div>
        </form>
        {session.kind === 'jellyfin' && (
          <div className="actions" style={{ marginTop: 14 }}>
            <button
              type="button"
              className="btn"
              onClick={onSample}
            >
              Putuskan dan pakai mode contoh
            </button>
          </div>
        )}
        <p className="hint">
          Script install menaruh akun Jellyfin di <code>reelbase.config.json</code>, jadi app masuk sendiri tanpa
          form ini. Sesi lalu disimpan di <code>localStorage</code> browser. Kalau server memakai HTTPS dengan
          sertifikat sendiri, buka dulu alamatnya di tab lain dan terima sertifikatnya.
        </p>
      </div>
    </>
  )
}
