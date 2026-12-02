import type { Item, Session } from './types'
import { imageUrl } from './jellyfin'

export const isAnime = (item: Item) =>
  Boolean(
    item.Genres?.includes('Anime') ||
      (item.Genres?.includes('Animation') && item.ProductionLocations?.includes('Japan')),
  )

export const runtime = (ticks?: number) => {
  if (!ticks) return ''
  const minutes = Math.round(ticks / 600_000_000)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h > 0 ? `${h}j ${m}m` : `${m}m`
}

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

/** Neutral plate drawn from the item id, used when the server has no image. */
const plateColors = (seed: string): [string, string] => {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360
  return [`hsl(${h} 26% 26%)`, `hsl(${(h + 40) % 360} 30% 10%)`]
}

export function Art({
  item,
  session,
  kind,
  width,
  eager,
}: {
  item: Item
  session: Session
  kind: 'primary' | 'backdrop'
  width: number
  eager?: boolean
}) {
  const src = imageUrl(item, session, kind, width)
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={width}
        height={kind === 'primary' ? Math.round(width * 1.5) : Math.round((width * 9) / 16)}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
      />
    )
  }
  const [a, b] = item.Sample?.art ?? plateColors(item.Id)
  return (
    <div className="plate" style={{ ['--plate-a' as string]: a, ['--plate-b' as string]: b }}>
      <span className="plate-code">{item.Sample ? 'CONTOH' : 'TANPA GAMBAR'}</span>
      <span className="plate-title">{item.Name}</span>
    </div>
  )
}

export function Card({
  item,
  session,
  shape = 'wide',
  onOpen,
}: {
  item: Item
  session: Session
  shape?: 'wide' | 'poster'
  onOpen: (item: Item) => void
}) {
  const progress = progressOf(item)
  const sub = [item.ProductionYear, item.Type === 'Series' ? `${item.ChildCount ?? '?'} episode` : runtime(item.RunTimeTicks)]
    .filter(Boolean)
    .join(' · ')

  return (
    <button type="button" className="card" data-shape={shape} onClick={() => onOpen(item)}>
      <div className="card-frame">
        <Art item={item} session={session} kind="primary" width={shape === 'poster' ? 360 : 640} />
        {progress > 0 && (
          <div className="card-progress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>
      <div className="card-caption">
        <div className="name">{item.Name}</div>
        <div className="sub">{sub}</div>
      </div>
    </button>
  )
}

export function Rail({
  title,
  count,
  shape = 'wide',
  items,
  session,
  onOpen,
}: {
  title: string
  count?: string
  shape?: 'wide' | 'poster'
  items: Item[]
  session: Session
  onOpen: (item: Item) => void
}) {
  if (items.length === 0) return null
  return (
    <section className="section" aria-label={title}>
      <div className="section-head">
        <h2>{title}</h2>
        {count && <span className="count">{count}</span>}
      </div>
      <div className="rail" data-shape={shape}>
        {items.map((item) => (
          <Card key={item.Id} item={item} session={session} shape={shape} onOpen={onOpen} />
        ))}
      </div>
    </section>
  )
}

export function Grid({ items, session, onOpen }: { items: Item[]; session: Session; onOpen: (item: Item) => void }) {
  return (
    <div className="card-grid">
      {items.map((item) => (
        <Card key={item.Id} item={item} session={session} shape="poster" onOpen={onOpen} />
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
