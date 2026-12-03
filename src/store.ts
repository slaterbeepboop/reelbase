/**
 * The reader's own catalogue. Everything the library holds is copied in here on load,
 * so one store answers "what do I track, and have I watched it" whether or not a file
 * exists in Jellyfin. Availability is read from the library, never stored.
 */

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

export const epKey = (season: number, episode: number) => `${season}:${episode}`

const SESSION_KEY = 'reelbase.session'
const TRACK_KEY = 'reelbase.track'
const OPTOUT_KEY = 'reelbase.ignoreConfig'

export function readTrack(): TrackEntry[] {
  try {
    const raw = localStorage.getItem(TRACK_KEY)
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

export function writeTrack(entries: TrackEntry[]) {
  localStorage.setItem(TRACK_KEY, JSON.stringify(entries))
}

export function readRawSession<T>(): T | undefined {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    return raw ? (JSON.parse(raw) as T) : undefined
  } catch {
    return undefined
  }
}

export function saveSession(value: unknown) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(value))
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY)
}

/** Set when the reader chose offline mode, so the install config stops signing them in. */
export const configIgnored = () => localStorage.getItem(OPTOUT_KEY) === '1'

export const setConfigIgnored = (value: boolean) => {
  if (value) localStorage.setItem(OPTOUT_KEY, '1')
  else localStorage.removeItem(OPTOUT_KEY)
}
