import { useEffect, useRef, useState } from 'react'
import type { CatalogEntry, Item, Session } from './types'
import { titleKey } from './identity'
import { imageUrl, playUrl } from './jellyfin'
import { t } from './lang'
import type { TrackEntry, TrackStatus } from './store'
import {
  IconAvailable,
  IconDone,
  IconLater,
  IconMissing,
  IconPlay,
  IconTracked,
  IconUntracked,
  IconWatching,
} from './icons'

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
    item.Type === 'Series' ? (count ? t('common.episodes', { n: count }) : '') : runtime(item.RunTimeTicks),
    item.OfficialRating,
  ]
    .filter(Boolean)
    .join(' · ')

  return {
    // Provider id first: the same title bookmarked from search and from the detail page
    // must be one entry, not two.
    key: titleKey(item.ProviderIds, item.Name, item.ProductionYear, item.Id),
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
/**
 * The card's only controls, in the top corner: what the file is, and where it stands.
 * Play is the availability mark itself, so one glyph answers "can I watch this" and
 * "watch it" at once. The bookmark beside it cycles through the three list states.
 */
export function CardControls({
  card,
  session,
  tracked,
  onTrack,
  onStatus,
}: {
  card: CardData
  session: Session
  tracked?: TrackStatus
  onTrack?: (card: CardData) => void
  onStatus?: (card: CardData, status: TrackStatus | undefined) => void
}) {
  const play = card.item ? playUrl(session, card.item) : undefined
  const available = card.availability === 'available'

  return (
    <div className="marks">
      {play ? (
        <a
          className="mark mark-btn"
          data-kind="available"
          href={play}
          target="_blank"
          rel="noreferrer"
          aria-label={t('card.play', { name: card.name })}
          title={t('card.playShort')}
        >
          <IconPlay />
        </a>
      ) : (
        <span className="mark" data-kind={available ? 'available' : 'missing'}>
          {available ? <IconAvailable /> : <IconMissing />}
          <span className="sr-only">{available ? t('detail.inJellyfin') : t('detail.notInJellyfin')}</span>
        </span>
      )}
      {onStatus ? (
        <StatusCycle value={tracked} variant="compact" onChange={(next) => onStatus(card, next)} />
      ) : onTrack ? (
        <button
          type="button"
          className="mark mark-btn"
          data-kind={tracked ? 'tracked' : 'untracked'}
          onClick={() => onTrack(card)}
          aria-label={tracked ? t('card.remove', { name: card.name }) : t('card.add', { name: card.name })}
          title={tracked ? t('card.removeShort') : t('card.addShort')}
        >
          {tracked ? <IconTracked /> : <IconUntracked />}
        </button>
      ) : null}
    </div>
  )
}

function TrackButton({
  card,
  tracked,
  onTrack,
  label = t('card.addShort'),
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
      title={tracked ? t('card.tracked') : label}
    >
      {tracked ? t('status.label') : label}
    </button>
  )
}

export function Card({
  card,
  session,
  shape = 'poster',
  tracked,
  onTrack,
  onStatus,
  onOpen,
}: {
  card: CardData
  session: Session
  shape?: 'wide' | 'poster'
  tracked?: TrackStatus
  /** Kept for the Daftar shelf, where a card removes its own row. */
  onTrack?: (card: CardData) => void
  /** When present, the top corner carries the status cycle. */
  onStatus?: (card: CardData, status: TrackStatus | undefined) => void
  /** Kept so callers can pass one handler down; the frame is already a link. */
  onOpen?: (card: CardData) => void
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
        <CardControls
          card={card}
          session={session}
          tracked={tracked}
          onTrack={onTrack}
          onStatus={onStatus}
        />
        <a className="card-hit" href={href} aria-label={t('card.details', { name: card.name })} />
        <div className="card-hover">
          <p className="card-title">{card.name}</p>
          {card.meta && <p className="card-meta">{card.meta}</p>}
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
  onStatus,
  onOpen,
}: {
  title: string
  count?: string
  shape?: 'wide' | 'poster'
  cards: CardData[]
  session: Session
  trackOf: (key: string, name?: string, year?: number) => TrackStatus | undefined
  onTrack: (card: CardData) => void
  onStatus?: (card: CardData, status: TrackStatus | undefined) => void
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
            tracked={trackOf(card.key, card.name, card.year)}
            onTrack={onTrack}
            onStatus={onStatus}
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
  onStatus,
  onOpen,
}: {
  cards: CardData[]
  session: Session
  shape?: 'wide' | 'poster'
  trackOf: (key: string, name?: string, year?: number) => TrackStatus | undefined
  onTrack: (card: CardData) => void
  onStatus?: (card: CardData, status: TrackStatus | undefined) => void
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
          tracked={trackOf(card.key, card.name, card.year)}
          onTrack={onTrack}
          onStatus={onStatus}
          onOpen={onOpen}
        />
      ))}
    </div>
  )
}

/** A function, not a constant: a module-level record froze the language at import. */
export const statusLabel = (status: TrackStatus) => t(`status.${status}`)

const STATUS_ORDER: TrackStatus[] = ['watching', 'later', 'done']
const STATUS_ICON = { watching: IconWatching, later: IconLater, done: IconDone }

/** Press order: no bookmark, then the three states, then back to no bookmark. */
const CYCLE: (TrackStatus | undefined)[] = [undefined, 'later', 'watching', 'done']

const nextLabel = (value: TrackStatus | undefined) => t(`status.next.${value ?? 'none'}`)

/**
 * One button that shows the current state and cycles through it. A row of three
 * buttons asked the reader to parse a control before knowing the answer; this one
 * answers first, and only changes when pressed.
 */
export function StatusCycle({
  value,
  onChange,
  variant = 'full',
}: {
  value?: TrackStatus
  onChange: (status: TrackStatus | undefined) => void
  variant?: 'full' | 'compact'
}) {
  const [notice, setNotice] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current)
    },
    [],
  )

  const index = CYCLE.indexOf(value)
  const next = CYCLE[(index + 1) % CYCLE.length]
  const Icon = value ? STATUS_ICON[value] : IconUntracked
  const label = value ? statusLabel(value) : t('status.none')

  const press = () => {
    onChange(next)
    setNotice(next ? statusLabel(next) : t('status.removed'))
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNotice(null), 2200)
  }

  return (
    <span className="cycle" data-variant={variant} data-state={value ?? 'none'}>
      <button
        type="button"
        className="cycle-btn"
        onClick={press}
        aria-label={
          next
            ? t('status.cycleAria', { label, next: statusLabel(next).toLowerCase() })
            : t('status.cycleAriaRemove', { label })
        }
        title={nextLabel(value)}
      >
        <Icon />
        {variant === 'full' && <span>{label}</span>}
      </button>
      <span className="cycle-toast" role="status" aria-live="polite" data-visible={notice !== null}>
        {notice ?? ''}
      </span>
    </span>
  )
}

export function EmptyState({
  title,
  body,
  extra,
  action,
}: {
  title: string
  body: string
  /** Sits between the text and the action, for anything the body has to point at. */
  extra?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className="state" role="status">
      <h2>{title}</h2>
      <p>{body}</p>
      {extra}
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
