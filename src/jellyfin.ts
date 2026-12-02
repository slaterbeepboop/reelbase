import type { Item, Session } from './types'

const CLIENT = 'Reelbase'
const VERSION = '0.1.0'
const FIELDS =
  'Overview,Genres,Path,ProductionLocations,ProductionYear,RunTimeTicks,ImageTags,BackdropImageTags,UserData,OfficialRating,CommunityRating,Studios,Status,ChildCount,RecursiveItemCount,ProviderIds,Taglines,People,PrimaryImageAspectRatio'

export const normalizeBase = (raw: string) => raw.trim().replace(/\/+$/, '')

const deviceId = () => {
  const key = 'reelbase.device'
  let id = localStorage.getItem(key)
  if (!id) {
    // crypto.randomUUID needs a secure context, and the app is often served over plain HTTP.
    id =
      typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(key, id)
  }
  return id
}

const authHeader = (token?: string) =>
  `MediaBrowser Client="${CLIENT}", Device="Web", DeviceId="${deviceId()}", Version="${VERSION}"${
    token ? `, Token="${token}"` : ''
  }`

export async function request<T>(base: string, path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const { token, ...rest } = init
  const res = await fetch(`${base}${path}`, {
    ...rest,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: authHeader(token),
      ...(rest.headers ?? {}),
    },
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`${res.status} ${res.statusText}${detail ? ` · ${detail.slice(0, 140)}` : ''}`)
  }
  return (await res.json()) as T
}

export async function login(
  base: string,
  username: string,
  password: string,
  publicUrl?: string,
  tmdbApiKey?: string,
): Promise<Session> {
  const url = normalizeBase(base)
  const data = await request<{ AccessToken: string; User: { Id: string; Name: string } }>(
    url,
    '/Users/AuthenticateByName',
    { method: 'POST', body: JSON.stringify({ Username: username, Pw: password }) },
  )
  return {
    kind: 'jellyfin',
    base: url,
    publicUrl: normalizeBase(publicUrl || url),
    token: data.AccessToken,
    userId: data.User.Id,
    userName: data.User.Name,
    tmdbApiKey,
  }
}

export async function connectWithKey(base: string, apiKey: string, publicUrl?: string): Promise<Session> {
  const url = normalizeBase(base)
  const me = await request<{ Id: string; Name: string }>(url, '/Users/Me', { token: apiKey })
  return {
    kind: 'jellyfin',
    base: url,
    publicUrl: normalizeBase(publicUrl || url),
    token: apiKey,
    userId: me.Id,
    userName: me.Name,
  }
}

type ItemsResponse = { Items: Item[] }

export async function fetchLibrary(s: Extract<Session, { kind: 'jellyfin' }>): Promise<Item[]> {
  const query = new URLSearchParams({
    Recursive: 'true',
    IncludeItemTypes: 'Movie,Series',
    Fields: FIELDS,
    SortBy: 'SortName',
    SortOrder: 'Ascending',
    EnableImages: 'true',
    EnableImageTypes: 'Primary,Backdrop',
    ImageTypeLimit: '1',
    Limit: '1200',
  })
  const data = await request<ItemsResponse>(s.base, `/Users/${s.userId}/Items?${query}`, { token: s.token })
  return data.Items ?? []
}

export async function fetchResume(s: Extract<Session, { kind: 'jellyfin' }>): Promise<Item[]> {
  const query = new URLSearchParams({
    Limit: '24',
    MediaTypes: 'Video',
    Fields: FIELDS,
    EnableImages: 'true',
    EnableImageTypes: 'Primary,Backdrop',
  })
  try {
    const data = await request<ItemsResponse>(s.base, `/Users/${s.userId}/Items/Resume?${query}`, {
      token: s.token,
    })
    return data.Items ?? []
  } catch {
    // Older servers dropped the user path; resume is a rail, so a miss is not fatal.
    return []
  }
}

export async function fetchEpisodes(
  s: Extract<Session, { kind: 'jellyfin' }>,
  seriesId: string,
): Promise<Item[]> {
  const query = new URLSearchParams({
    userId: s.userId,
    Fields: 'Overview,RunTimeTicks,ImageTags,UserData',
    EnableImages: 'true',
    EnableImageTypes: 'Primary',
  })
  const data = await request<ItemsResponse>(s.base, `/Shows/${seriesId}/Episodes?${query}`, { token: s.token })
  return data.Items ?? []
}

export async function setFavorite(
  s: Extract<Session, { kind: 'jellyfin' }>,
  itemId: string,
  on: boolean,
): Promise<void> {
  await request(s.base, `/Users/${s.userId}/FavoriteItems/${itemId}`, {
    method: on ? 'POST' : 'DELETE',
    token: s.token,
  })
}

export async function setPlayed(
  s: Extract<Session, { kind: 'jellyfin' }>,
  itemId: string,
  on: boolean,
): Promise<void> {
  await request(s.base, `/Users/${s.userId}/PlayedItems/${itemId}`, {
    method: on ? 'POST' : 'DELETE',
    token: s.token,
  })
}

export function imageUrl(item: Item, s: Session, kind: 'primary' | 'backdrop', width: number): string | undefined {
  if (s.kind !== 'jellyfin') return undefined
  if (kind === 'backdrop') {
    const tag = item.BackdropImageTags?.[0]
    if (!tag) return undefined
    return `${s.base}/Items/${item.Id}/Images/Backdrop/0?maxWidth=${width}&tag=${tag}&api_key=${s.token}`
  }
  const tag = item.ImageTags?.Primary
  if (!tag) return undefined
  return `${s.base}/Items/${item.Id}/Images/Primary?maxWidth=${width}&tag=${tag}&api_key=${s.token}`
}

/** Playback stays in Jellyfin: we only hand over a deep link. */
export function playUrl(s: Session, item: Item): string | undefined {
  if (s.kind !== 'jellyfin') return undefined
  return `${s.publicUrl}/web/index.html#/details?id=${item.Id}`
}

export function serverDashboardUrl(s: Session): string | undefined {
  if (s.kind !== 'jellyfin') return undefined
  return `${s.publicUrl}/web/index.html#/dashboard/libraries`
}
