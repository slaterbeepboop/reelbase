export type TrackStatus = 'watching' | 'later' | 'done'

/** A saved intention. It carries a snapshot so a title stays readable when it is not on disk. */
export type TrackEntry = {
  key: string
  status: TrackStatus
  name: string
  type: 'Movie' | 'Series'
  year?: number
  imageUrl?: string
  genres?: string[]
  localId?: string
  anime?: boolean
  addedAt: number
}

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
    // Same key twice is one bookmark. Different keys with the same name are kept: a
    // remake and the original really are two titles.
    return parsed.filter((entry): entry is TrackEntry => {
      if (!entry?.key || !entry?.name || !entry?.status) return false
      if (seen.has(entry.key)) return false
      seen.add(entry.key)
      return true
    })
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
