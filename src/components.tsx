import { useEffect, useRef, useState } from 'react'
import type { CatalogEntry, Item, Session } from './types'
import { titleKey } from './identity'
import { imageUrl, playUrl } from './jellyfin'
import { t } from './lang'
import { epKey, type TrackEntry } from './store'
import { IconDone, IconMissing, IconPlay, IconTracked, IconUntracked } from './icons'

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
  /** Provider ids travel with the card, so a title tracked from search can be looked up later. */
  providerIds?: Record<string, string>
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
    providerIds: item.ProviderIds,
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
    providerIds: entry.providerIds,
  }
}

/**
 * A tracked title, with the library item filled in when the file is on disk. The store
 * holds the intent; the library holds the file, so the same entry becomes playable the
 * moment the file is scanned in.
 */
export function trackToCard(entry: TrackEntry, item?: Item): CardData {
  const base: CardData = item
    ? itemToCard(item)
    : {
        key: entry.key,
        name: entry.name,
        type: entry.type,
        year: entry.year,
        availability: 'missing',
        imageUrl: entry.imageUrl,
        genres: entry.genres,
        anime: entry.anime,
        overview: entry.overview,
        providerIds: entry.providerIds,
      }
  return {
    ...base,
    key: entry.key,
    name: entry.name,
    availability: item ? 'available' : 'missing',
    localId: item?.Id,
    item,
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
  // Jellyfin first, then the catalogue image: an item can exist with no artwork at all.
  const poster = (card.item ? imageUrl(card.item, session, 'primary', width) : undefined) ?? remote
  const backdrop = card.item ? imageUrl(card.item, session, 'backdrop', width) : undefined
  // Backdrops fall back to the poster: Jellyfin only keeps the poster for most titles.
  const src = kind === 'backdrop' ? (backdrop ?? poster) : poster

  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={width}
        height={height}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
        // The AniDB CDN answers 404 when a Referer is sent at all.
        referrerPolicy="no-referrer"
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

/**
 * The card's controls, in the top corner. Left to right: whether the file is on disk
 * (play, or a crossed cloud that does nothing), whether it is watched, and whether it is
 * in the reader's own catalogue at all.
 */
export function CardControls({
  card,
  session,
  watched,
  onWatched,
  tracked,
  onTrack,
}: {
  card: CardData
  session: Session
  watched?: boolean
  onWatched?: (next: boolean) => void
  tracked?: boolean
  onTrack?: (card: CardData) => void
}) {
  const play = card.item ? playUrl(session, card.item) : undefined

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
        <span className="mark" data-kind="missing">
          <IconMissing />
          <span className="sr-only">{t('detail.notInJellyfin')}</span>
        </span>
      )}
      {onWatched && (
        <WatchedTick variant="mark" watched={Boolean(watched)} name={card.name} onChange={onWatched} />
      )}
      {/* Bookmarking happens here; un-bookmarking only on the detail page, where the
          whole entry is visible and the button can say what it removes. */}
      {onTrack &&
        (tracked ? (
          <span className="mark" data-kind="tracked" title={t('card.tracked')}>
            <IconTracked />
            <span className="sr-only">{t('card.tracked')}</span>
          </span>
        ) : (
          <button
            type="button"
            className="mark mark-btn"
            data-kind="untracked"
            onClick={() => onTrack(card)}
            aria-label={t('card.add', { name: card.name })}
            title={t('card.addShort')}
          >
            <IconUntracked />
          </button>
        ))}
    </div>
  )
}

export function Card({
  card,
  session,
  shape = 'poster',
  watched,
  onWatched,
  tracked,
  onTrack,
  onOpen,
}: {
  card: CardData
  session: Session
  shape?: 'wide' | 'poster'
  watched?: boolean
  /** When present, the card carries the watched tick. */
  onWatched?: (next: boolean) => void
  /** Whether the title sits in the reader's own catalogue. */
  tracked?: boolean
  /** When present, the card carries the catalogue bookmark. */
  onTrack?: (card: CardData) => void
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
          watched={watched}
          onWatched={onWatched}
          tracked={tracked}
          onTrack={onTrack}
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

export function CardGrid({
  cards,
  session,
  shape = 'poster',
  watchedOf,
  onWatched,
  onTrack,
  trackedOf,
  onOpen,
}: {
  cards: CardData[]
  session: Session
  shape?: 'wide' | 'poster'
  watchedOf?: (card: CardData) => boolean
  onWatched?: (card: CardData, next: boolean) => void
  /** Present only where adding to the catalogue is the point: search results. */
  onTrack?: (card: CardData) => void
  trackedOf?: (card: CardData) => boolean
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
          watched={watchedOf?.(card)}
          onWatched={onWatched ? (next) => onWatched(card, next) : undefined}
          tracked={trackedOf?.(card)}
          onTrack={onTrack}
          onOpen={onOpen}
        />
      ))}
    </div>
  )
}

/**
 * One tick, watched or not. The same control in the detail hero and on every episode
 * row, so a title with no file can still be marked as seen.
 */
export function WatchedTick({
  watched,
  onChange,
  name,
  variant = 'full',
}: {
  watched: boolean
  onChange: (next: boolean) => void
  name: string
  variant?: 'full' | 'mark'
}) {
  return (
    <button
      type="button"
      className={variant === 'full' ? 'tick' : 'mark mark-btn'}
      data-kind={variant === 'mark' ? (watched ? 'watched' : 'unwatched') : undefined}
      aria-pressed={watched}
      aria-label={watched ? t('card.watchedOn', { name }) : t('card.watchedOff', { name })}
      title={watched ? t('card.watchedHintOn') : t('card.watchedHintOff')}
      onClick={() => onChange(!watched)}
    >
      <IconDone />
      {variant === 'full' && <span>{watched ? t('detail.watched') : t('detail.notWatched')}</span>}
    </button>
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

/** The store entry for one card. `watched` is the only state a card can bring with it. */
export function entryFromCard(card: CardData, watched = false): TrackEntry {
  return {
    key: card.key,
    name: card.name,
    type: card.type,
    year: card.year,
    imageUrl: posterUrl(card.imageUrl),
    genres: card.genres,
    localId: card.localId,
    anime: card.anime,
    providerIds: card.providerIds,
    overview: card.overview,
    addedAt: Date.now(),
    watched,
  }
}

/** Watched state for one episode: a tick stored here wins over the server's own flag. */
export const episodeWatched = (
  entry: TrackEntry | undefined,
  season: number,
  episode: number,
  serverPlayed?: boolean,
) => entry?.episodes?.[epKey(season, episode)] ?? serverPlayed === true
