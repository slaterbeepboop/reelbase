import type { Item, Session } from './types'
import { playUrl } from './jellyfin'

/**
 * Playing is a navigation into Jellyfin, so this is a link, not a button: a popup
 * call gets blocked when the click lacks user activation.
 */
export function PlayButton({
  item,
  session,
  label,
}: {
  item: Item
  session: Session
  label: string
}) {
  const href = playUrl(session, item)
  if (!href) {
    return (
      <a className="btn btn-primary" href="#/hubungkan">
        Hubungkan Jellyfin untuk memutar
      </a>
    )
  }
  return (
    <a className="btn btn-primary" href={href} target="_blank" rel="noreferrer">
      {label}
    </a>
  )
}
