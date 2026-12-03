import type { CatalogEntry, Item, Session } from './types'
import { request } from './jellyfin'
import { normalizeName, titleKey } from './identity'
import { getLang } from './lang'

/**
 * Only these two providers are used. OMDb answers every query with near-matches and
 * posters for some results only, which turns a clean search into a wall of duplicates.
 */
const KEPT_PROVIDERS = new Set(['TheMovieDb', 'AniDB'])

/** Providers whose results are anime. AniDB is the one the install script adds. */
const ANIME_PROVIDERS = new Set(['AniDB', 'AniList', 'AniSearch'])

/** RemoteSearch hands back /original/ artwork, which is far too heavy for a 150px card. */
const sized = (url?: string): string | undefined => {
  if (!url) return undefined
  return url.replace('/t/p/original/', '/t/p/w342/')
}

type RemoteResult = {
  Name?: string
  ProviderIds?: Record<string, string>
  ProductionYear?: number
  ImageUrl?: string
  Overview?: string
  SearchProviderName?: string
}

export const isAnimeItem = (item: Item) =>
  Boolean(
    item.Genres?.includes('Anime') ||
      (item.Genres?.includes('Animation') && item.ProductionLocations?.includes('Japan')) ||
      item.Path?.split('/').includes('Anime'),
  )

/** Every local title that a catalogue entry could be, matched by provider id, then by name. */
function localIndex(items: Item[]) {
  const byProvider = new Map<string, Item>()
  const byName = new Map<string, Item>()
  for (const item of items) {
    for (const [provider, value] of Object.entries(item.ProviderIds ?? {})) {
      byProvider.set(`${provider.toLowerCase()}:${value}`, item)
    }
    byName.set(`${normalizeName(item.Name)}|${item.ProductionYear ?? ''}`, item)
    byName.set(normalizeName(item.Name), item)
  }
  return { byProvider, byName }
}

const matchLocal = (
  index: ReturnType<typeof localIndex>,
  ids: Record<string, string>,
  name: string,
  year?: number,
): Item | undefined => {
  for (const [provider, value] of Object.entries(ids)) {
    const hit = index.byProvider.get(`${provider.toLowerCase()}:${value}`)
    if (hit) return hit
  }
  return index.byName.get(`${normalizeName(name)}|${year ?? ''}`) ?? index.byName.get(normalizeName(name))
}

/**
 * Searches TMDb and AniDB through Jellyfin's own remote search, then folds duplicate
 * providers into one entry and attaches what the local library already has.
 */
export async function searchCatalog(
  session: Extract<Session, { kind: 'jellyfin' }>,
  query: string,
  library: Item[],
): Promise<CatalogEntry[]> {
  const kinds: ('Movie' | 'Series')[] = ['Movie', 'Series']
  const responses = await Promise.all(
    kinds.map((kind) =>
      request<RemoteResult[]>(session.base, `/Items/RemoteSearch/${kind}`, {
        method: 'POST',
        token: session.token,
        // Jellyfin's own remote search follows this language, so results match the toggle.
        body: JSON.stringify({
          SearchInfo: { Name: query, IncludePeople: false, MetadataLanguage: getLang() },
        }),
      }).catch(() => [] as RemoteResult[]),
    ),
  )

  // One entry per title and year. The first provider to answer a group supplies the
  // artwork and synopsis; later providers only add ids, so AniDB cannot overwrite TMDb art.
  const grouped = new Map<string, CatalogEntry>()

  responses.forEach((results, index) => {
    const type = kinds[index]
    for (const result of results ?? []) {
      const name = result.Name?.trim()
      if (!name) continue
      const source = result.SearchProviderName ?? ''
      if (!KEPT_PROVIDERS.has(source)) continue

      const ids = result.ProviderIds ?? {}
      const year = result.ProductionYear
      const groupKey = `${type}|${normalizeName(name)}|${year ?? ''}`
      const existing =
        grouped.get(groupKey) ??
        (year === undefined
          ? [...grouped.values()].find((entry) => entry.type === type && normalizeName(entry.name) === normalizeName(name))
          : undefined)

      if (existing) {
        existing.providerIds = { ...existing.providerIds, ...ids }
        if (ANIME_PROVIDERS.has(source)) existing.anime = true
        if (!existing.overview && result.Overview) existing.overview = result.Overview
        if (!existing.imageUrl && result.ImageUrl) existing.imageUrl = sized(result.ImageUrl)
        continue
      }

      grouped.set(groupKey, {
        key: titleKey(ids, name, year),
        name,
        type,
        year,
        imageUrl: sized(result.ImageUrl),
        overview: result.Overview,
        providerIds: { ...ids },
        source,
        anime: ANIME_PROVIDERS.has(source),
        availability: 'missing',
      })
    }
  })

  const index = localIndex(library)
  // Two provider entries can resolve to the same file. One file, one card: keep the
  // entry that carries a synopsis, then the one with artwork.
  const byLocal = new Map<string, CatalogEntry>()
  const entries: CatalogEntry[] = []
  for (const entry of grouped.values()) {
    const local = matchLocal(index, entry.providerIds, entry.name, entry.year)
    if (!local) {
      entries.push(entry)
      continue
    }
    entry.availability = 'available'
    entry.localId = local.Id
    entry.localItem = local
    const seen = byLocal.get(local.Id)
    if (!seen) {
      byLocal.set(local.Id, entry)
      entries.push(entry)
      continue
    }
    // Merge both ways: whichever entry answered first may lack the art the other has.
    seen.overview = seen.overview ?? entry.overview
    seen.imageUrl = seen.imageUrl ?? entry.imageUrl
    seen.providerIds = { ...entry.providerIds, ...seen.providerIds }
    seen.anime = seen.anime || entry.anime
  }

  // One provider id, one card. Two results can name the same title differently (a year, a
  // subtitle) yet carry the same TMDb id; those are the same title, not two.
  const byKey = new Map<string, CatalogEntry>()
  for (const entry of entries) {
    const seen = byKey.get(entry.key)
    if (!seen) {
      byKey.set(entry.key, entry)
      continue
    }
    seen.overview = seen.overview ?? entry.overview
    seen.imageUrl = seen.imageUrl ?? entry.imageUrl
    seen.localId = seen.localId ?? entry.localId
    seen.localItem = seen.localItem ?? entry.localItem
    seen.anime = seen.anime || entry.anime
    seen.providerIds = { ...entry.providerIds, ...seen.providerIds }
    if (seen.availability === 'missing' && entry.availability === 'available') {
      seen.availability = 'available'
    }
  }

  return [...byKey.values()].sort((a, b) => {
    if (a.availability !== b.availability) return a.availability === 'available' ? -1 : 1
    return (b.year ?? 0) - (a.year ?? 0)
  })
}

/** Rebuilds one entry after a reload, using the name and year carried in the URL. */
export async function findCatalogEntry(
  session: Extract<Session, { kind: 'jellyfin' }>,
  library: Item[],
  key: string,
  name: string,
): Promise<CatalogEntry | undefined> {
  const entries = await searchCatalog(session, name, library)
  return entries.find((entry) => entry.key === key) ?? entries.find((entry) => normalizeName(entry.name) === normalizeName(name))
}

export function trailerFor(session: Session, providerIds?: Record<string, string>): string | undefined {
  if (session.kind !== 'jellyfin' || !session.tmdbApiKey) return undefined
  const tmdbId = providerIds?.Tmdb
  return tmdbId ? tmdbId : undefined
}

/** Jellyfin 12.4 stopped fetching trailers, so this asks TMDb directly through the dev proxy. */
export async function fetchTrailer(
  session: Session,
  providerIds: Record<string, string> | undefined,
  type: 'Movie' | 'Series',
): Promise<{ name: string; url: string } | undefined> {
  const tmdbId = trailerFor(session, providerIds)
  if (!tmdbId || session.kind !== 'jellyfin') return undefined
  const kind = type === 'Movie' ? 'movie' : 'tv'
  try {
    const data = await request<{ results?: { key: string; name: string; site: string; type: string }[] }>(
      '',
      `/tmdb/${kind}/${tmdbId}/videos?api_key=${encodeURIComponent(session.tmdbApiKey ?? '')}&language=en-US`,
    )
    const videos = data.results ?? []
    const pick = videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ?? videos.find((v) => v.site === 'YouTube')
    if (!pick) return undefined
    return { name: pick.name, url: `https://www.youtube-nocookie.com/embed/${pick.key}` }
  } catch {
    return undefined
  }
}
