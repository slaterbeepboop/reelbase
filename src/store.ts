export type TrackStatus = 'later' | 'watching' | 'done'

const SESSION_KEY = 'reelbase.session'
const TRACK_KEY = 'reelbase.track'
const OPTOUT_KEY = 'reelbase.ignoreConfig'

/** Set when the reader chose sample mode, so the install config stops signing them in. */
export const configIgnored = () => localStorage.getItem(OPTOUT_KEY) === '1'

export const setConfigIgnored = (value: boolean) => {
  if (value) localStorage.setItem(OPTOUT_KEY, '1')
  else localStorage.removeItem(OPTOUT_KEY)
}

export function readTrack(): Record<string, TrackStatus> {
  try {
    const raw = localStorage.getItem(TRACK_KEY)
    return raw ? (JSON.parse(raw) as Record<string, TrackStatus>) : {}
  } catch {
    return {}
  }
}

export function writeTrack(value: Record<string, TrackStatus>) {
  localStorage.setItem(TRACK_KEY, JSON.stringify(value))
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
