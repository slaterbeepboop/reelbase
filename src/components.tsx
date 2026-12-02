import type { CatalogEntry, Item, Session } from './types'
import { imageUrl, playUrl } from './jellyfin'
import type { TrackEntry, TrackStatus } from './store'
import { IconAvailable, IconInfo, IconMissing, IconPlay, IconTracked, IconUntracked } from './icons'

/** What a card needs, whether the title is on disk or only in the catalogue. */
export type CardData = {
  key: string
  name: string
  type: 'Movie' | 'Series'
  year?: number
  availability: 'available' | 'missing'
  localId?: string
  imageUrl?: string
  poster?: string
  meta?: string
  genres?: string[]
  progress?: number
  anime?: boolean
  overview?: string
  /** Local item, when there is one, so playback and progress can be read. */
  item?: Item
}

/** TMDb artwork arrives at /original/; a 172px card must not download 2000px. */
export const posterUrl = (url?: string): string | undefined =>
  url ? url.replace('/t/p/original/', '/t/p/w342/') : undefined

export const isAnime = (item: Item) =>
  Boolean(
    item.Genres?.includes('Anime') ||
      (item.Genres?.includes('Animation') && item.ProductionLocations?.includes('Japan')) ||
      item.Path?.split('/').includes('Anime'),
  )

export const runtime = (ticks?: number) => {
  if (!ticks) return ''
  const minutes = Math.round(ticks / 600_000_000)
  if (minutes < 1) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h > 0 ? `${h}j ${m}m` : `${m}m`
}

/** Jellyfin counts seasons in ChildCount and episodes in RecursiveItemCount. */
export const episodeCount = (item: Item) => item.RecursiveItemCount ?? item.ChildCount

export const progressOf = (item: Item) => {
  const p = item.UserData?.PlayedPercentage
  if (!p || item.UserData?.Played) return 0
  return Math.min(100, Math.max(0, p))
}

export const epCode = (item: Item) =>
  item.ParentIndexNumber && item.IndexNumber
    ? `M${item.ParentIndexNumber}·E${String(item.IndexNumber).padStart(2, '0')}`
    : item.IndexNumber
      ? `E${String(item.IndexNumber).padStart(2, '0')}`
      : ''

export function itemToCard(item: Item): CardData {
  const count = episodeCount(item)
  const meta = [
    item.ProductionYear,
    item.Type === 'Series' ? (count ? `${count} episode` : '') : runtime(item.RunTimeTicks),
    item.OfficialRating,
  ]
    .filter(Boolean)
    .join(' · ')

  return {
    key: item.Id,
    name: item.Name,
    type: item.Type === 'Movie' ? 'Movie' : 'Series',
    year: item.ProductionYear,
    availability: 'available',
    localId: item.Id,
    meta,
    genres: item.Genres,
    progress: progressOf(item),
    anime: isAnime(item),
    overview: item.Overview,
    item,
  }
}

export function entryToCard(entry: CatalogEntry): CardData {
  return {
    key: entry.key,
    name: entry.name,
    type: entry.type,
    year: entry.year,
    availability: entry.availability,
    localId: entry.localId,
    imageUrl: posterUrl(entry.imageUrl),
    item: entry.localItem,
    meta: [entry.year, entry.source].filter(Boolean).join(' · '),
    anime: entry.anime,
    overview: entry.overview,
  }
}

/** Neutral plate drawn from a string, used when neither server nor catalogue has an image. */
const plateColors = (seed: string): [string, string] => {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360
  return [`hsl(${h} 26% 26%)`, `hsl(${(h + 40) % 360} 30% 10%)`]
}

export function Poster({
  card,
  session,
  kind,
  width,
  eager,
}: {
  card: CardData
  session: Session
  kind: 'primary' | 'backdrop'
  width: number
  eager?: boolean
}) {
  const height = kind === 'primary' ? Math.round(width * 1.5) : Math.round((width * 9) / 16)
  const remote = posterUrl(card.imageUrl)
  const poster = card.item ? imageUrl(card.item, session, 'primary', width) : remote
  const backdrop = card.item ? imageUrl(card.item, session, 'backdrop', width) : undefined
  // Backdrops fall back to the poster: Jellyfin only keeps the poster for most titles.
  const src = kind === 'backdrop' ? (backdrop ?? poster) : (poster ?? remote)

  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={width}
        height={height}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
      />
    )
  }

  const [a, b] = plateColors(card.key)
  return (
    <div className="plate" style={{ ['--plate-a' as string]: a, ['--plate-b' as string]: b }}>
      <span className="plate-title">{card.name}</span>
    </div>
  )
}

/** Two marks, no words: on disk (play or crossed cloud) and tracked (filled or hollow). */
export function StatusMarks({ card, tracked }: { card: CardData; tracked?: TrackStatus }) {
  const available = card.availability === 'available'
  return (
    <div className="marks">
      <span className="mark" data-kind={available ? 'available' : 'missing'}>
        {available ? (
          <IconAvailable title="Ada di Jellyfin" />
        ) : (
          <IconMissing title="Belum ada di Jellyfin" />
        )}
        <span className="sr-only">{available ? 'Ada di Jellyfin' : 'Belum ada di Jellyfin'}</span>
      </span>
      <span className="mark" data-kind={tracked ? 'tracked' : 'untracked'}>
        {tracked ? <IconTracked title="Ada di Daftar" /> : <IconUntracked title="Belum di Daftar" />}
        <span className="sr-only">{tracked ? 'Ada di Daftar' : 'Belum di Daftar'}</span>
      </span>
    </div>
  )
}

function TrackButton({
  card,
  tracked,
  onTrack,
  label = 'Tambah ke Daftar',
}: {
  card: CardData
  tracked: TrackStatus | undefined
  onTrack: (card: CardData) => void
  label?: string
}) {
  return (
    <button
      type="button"
      className="card-action"
      aria-pressed={Boolean(tracked)}
      onClick={() => onTrack(card)}
      title={tracked ? 'Sudah ada di Daftar, klik untuk mengubah status' : label}
    >
      {tracked ? 'Di Daftar' : label}
    </button>
  )
}

export function Card({
  card,
  session,
  shape = 'poster',
  tracked,
  onTrack,
  onOpen,
}: {
  card: CardData
  session: Session
  shape?: 'wide' | 'poster'
  tracked?: TrackStatus
  /** Bookmarking lives on search results and detail pages, not on library galleries. */
  onTrack?: (card: CardData) => void
  onOpen: (card: CardData) => void
}) {
  const href = card.localId ? `#/judul/${card.localId}` : `#/katalog/${card.key}?n=${encodeURIComponent(card.name)}`
  const play = card.item ? playUrl(session, card.item) : undefined

  return (
    <article className="card" data-shape={shape} data-availability={card.availability}>
      <div className="card-frame">
        <Poster
          card={card}
          session={session}
          kind="primary"
          width={shape === 'poster' ? 360 : 640}
        />
        {card.progress ? (
          <div className="card-progress" aria-hidden="true">
            <span style={{ width: `${card.progress}%` }} />
          </div>
        ) : null}
        <StatusMarks card={card} tracked={tracked} />
        <a className="card-hit" href={href} aria-label={`${card.name}, lihat detail`} />
        <div className="card-hover">
          <p className="card-title">{card.name}</p>
          {card.meta && <p className="card-meta">{card.meta}</p>}
          <div className="card-hover-actions">
            {play ? (
              <a
                className="card-action primary"
                href={play}
                target="_blank"
                rel="noreferrer"
                aria-label={`Putar ${card.name} di Jellyfin`}
              >
                <IconPlay />
              </a>
            ) : null}
            {onTrack && (
              <button
                type="button"
                className="card-action"
                aria-pressed={Boolean(tracked)}
                onClick={() => onTrack(card)}
                aria-label={tracked ? `Hapus ${card.name} dari Daftar` : `Tambah ${card.name} ke Daftar`}
              >
                {tracked ? <IconTracked /> : <IconUntracked />}
              </button>
            )}
            <button type="button" className="card-action" onClick={() => onOpen(card)} aria-label={`Detail ${card.name}`}>
              <IconInfo />
            </button>
          </div>
        </div>
      </div>
    </article>
  )
}

export function Rail({
  title,
  count,
  shape = 'poster',
  cards,
  session,
  trackOf,
  onTrack,
  onOpen,
}: {
  title: string
  count?: string
  shape?: 'wide' | 'poster'
  cards: CardData[]
  session: Session
  trackOf: (key: string) => TrackStatus | undefined
  onTrack: (card: CardData) => void
  onOpen: (card: CardData) => void
}) {
  if (cards.length === 0) return null
  return (
    <section className="section" aria-label={title}>
      <div className="section-head">
        <h2>{title}</h2>
        {count && <span className="count">{count}</span>}
      </div>
      <div className="rail" data-shape={shape}>
        {cards.map((card) => (
          <Card
            key={card.key}
            card={card}
            session={session}
            shape={shape}
            tracked={trackOf(card.key)}
            onTrack={onTrack}
            onOpen={onOpen}
          />
        ))}
      </div>
    </section>
  )
}

export function CardGrid({
  cards,
  session,
  shape = 'poster',
  trackOf,
  onTrack,
  onOpen,
}: {
  cards: CardData[]
  session: Session
  shape?: 'wide' | 'poster'
  trackOf: (key: string) => TrackStatus | undefined
  onTrack: (card: CardData) => void
  onOpen: (card: CardData) => void
}) {
  return (
    <div className="card-grid" data-shape={shape}>
      {cards.map((card) => (
        <Card
          key={card.key}
          card={card}
          session={session}
          shape={shape}
          tracked={trackOf(card.key)}
          onTrack={onTrack}
          onOpen={onOpen}
        />
      ))}
    </div>
  )
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="state" role="status">
      <h2>{title}</h2>
      <p>{body}</p>
      {action}
    </div>
  )
}

export function RailSkeleton() {
  return (
    <section className="section" aria-hidden="true">
      <div className="section-head">
        <div className="skeleton" style={{ width: 180, height: 18 }} />
      </div>
      <div className="rail">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="skeleton" style={{ aspectRatio: '16 / 9' }} />
        ))}
      </div>
    </section>
  )
}

export function trackFromCard(card: CardData, status: TrackStatus): TrackEntry {
  return {
    key: card.key,
    status,
    name: card.name,
    type: card.type,
    year: card.year,
    imageUrl: posterUrl(card.imageUrl),
    genres: card.genres,
    localId: card.localId,
    anime: card.anime,
    addedAt: Date.now(),
  }
}
