/**
 * Outside metadata for the title pages. Films and series come from TMDb; anime comes
 * from AniList, which is the one anime catalogue with a free JSON API, no key, and
 * open CORS. A language the source does not have falls back to English, and the page
 * keeps the text Jellyfin stored when both come back empty.
 *
 * Titles are deliberately not localised: the cards, the rails and the `#/judul/<key>`
 * route all carry the Jellyfin name, so only the synopsis, the genres and the episode
 * text follow the switch.
 *
 * Only TMDb carries Indonesian, so it answers first for anime too and AniList is the
 * fallback for a title with no TMDb id. Neither AniDB nor AniList has anything but
 * English (they also carry romaji and Japanese).
 */
import type { Session } from './types'
import type { Lang } from './lang'

export type TitleMeta = { overview?: string; genres?: string[] }
export type EpisodeMeta = { name?: string; overview?: string }

const cache = new Map<string, unknown>()

async function json<T>(url: string): Promise<T | undefined> {
  try {
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) return undefined
    return (await res.json()) as T
  } catch {
    return undefined
  }
}

async function cached<T>(key: string, load: () => Promise<T | undefined>): Promise<T | undefined> {
  if (!cache.has(key)) cache.set(key, await load())
  return cache.get(key) as T | undefined
}

const tmdbLang = (lang: Lang) => (lang === 'id' ? 'id-ID' : 'en-US')

type TmdbDetail = {
  title?: string
  name?: string
  overview?: string
  genres?: { name: string }[]
  number_of_seasons?: number
}

async function tmdbTitle(
  session: Session,
  tmdbId: string,
  type: 'Movie' | 'Series',
  lang: Lang,
): Promise<TmdbDetail | undefined> {
  if (session.kind !== 'jellyfin' || !session.tmdbApiKey) return undefined
  const kind = type === 'Movie' ? 'movie' : 'tv'
  const key = encodeURIComponent(session.tmdbApiKey)
  const load = (tag: string) =>
    cached<TmdbDetail>(`tmdb:${kind}:${tmdbId}:${tag}`, () =>
      json<TmdbDetail>(`/tmdb/${kind}/${tmdbId}?api_key=${key}&language=${tag}`),
    )
  const wanted = await load(tmdbLang(lang))
  if (wanted?.overview) return wanted
  return (await load('en-US')) ?? wanted
}

type AniMedia = {
  title?: { romaji?: string; english?: string }
  description?: string
  genres?: string[]
}

const ANILIST_QUERY = `query ($search: String) {
  Media(search: $search, type: ANIME) {
    title { romaji english }
    description
    genres
  }
}`

const stripHtml = (value?: string) =>
  value
    ? value
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    : undefined

/**
 * AniList matches on the search string alone, so a remake or a same-named special can
 * win. The year is only used for the cache key today; tighten the match here if a
 * wrong synopsis ever shows up.
 */
async function anilistTitle(name: string, year: number | undefined): Promise<TitleMeta | undefined> {
  const payload = await cached<{ data?: { Media?: AniMedia } }>(`anilist:${name}:${year ?? ''}`, async () => {
    try {
      const res = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query: ANILIST_QUERY, variables: { search: name } }),
      })
      if (!res.ok) return undefined
      return (await res.json()) as { data?: { Media?: AniMedia } }
    } catch {
      return undefined
    }
  })
  const media = payload?.data?.Media
  if (!media) return undefined
  // AniList carries no Indonesian text, so Indonesian mode shows the English synopsis.
  // That is the English fallback, not a missing branch.
  return { overview: stripHtml(media.description), genres: media.genres }
}

export async function fetchTitleMeta(
  session: Session,
  providerIds: Record<string, string> | undefined,
  opts: { anime: boolean; type: 'Movie' | 'Series'; name: string; year?: number; lang: Lang },
): Promise<TitleMeta | undefined> {
  const tmdbId = providerIds?.Tmdb
  if (tmdbId) {
    const detail = await tmdbTitle(session, tmdbId, opts.type, opts.lang)
    // An anime with a TMDb record but no synopsis there still gets a better one from
    // AniList, so only a non-anime stops here with nothing.
    if (detail && (detail.overview || !opts.anime)) {
      return { overview: detail.overview, genres: detail.genres?.map((genre) => genre.name) }
    }
  }
  if (opts.anime) return anilistTitle(opts.name, opts.year)
  return undefined
}

/**
 * How many seasons TMDb knows, for a title with no file in Jellyfin: the episode list of
 * a tracked-only series has to come from somewhere, and the server has no rows for it.
 */
export async function fetchSeasonCount(
  session: Session,
  providerIds: Record<string, string> | undefined,
  lang: Lang,
): Promise<number | undefined> {
  const tmdbId = providerIds?.Tmdb
  if (!tmdbId) return undefined
  const detail = await tmdbTitle(session, tmdbId, 'Series', lang)
  return detail?.number_of_seasons || undefined
}

type TmdbSeason = { episodes?: { episode_number: number; name?: string; overview?: string }[] }

/** "Episode 7" is TMDb's untranslated stub, not a title a reader should see. */
const isPlaceholder = (name?: string) => !name || /^episode\s+\d+$/i.test(name.trim())

/**
 * Episode text is TMDb only, anime included: AniList has no per-episode records, only a
 * streaming-episode list for the few shows that are licensed, one English title each and
 * no synopsis. An episode TMDb does not know keeps the text Jellyfin stored.
 */
export async function fetchSeasonMeta(
  session: Session,
  tmdbId: string | undefined,
  season: number,
  lang: Lang,
): Promise<Map<number, EpisodeMeta> | undefined> {
  if (session.kind !== 'jellyfin' || !session.tmdbApiKey || !tmdbId) return undefined
  const key = encodeURIComponent(session.tmdbApiKey)
  const load = (tag: string) =>
    cached<TmdbSeason>(`tmdb:season:${tmdbId}:${season}:${tag}`, () =>
      json<TmdbSeason>(`/tmdb/tv/${tmdbId}/season/${season}?api_key=${key}&language=${tag}`),
    )
  const wanted = await load(tmdbLang(lang))
  if (!wanted?.episodes?.length) return undefined
  // TMDb carries the translated season but often leaves an "Episode 7" placeholder and
  // no synopsis, so the English pass fills the gaps field by field rather than the whole
  // season, which would throw away the episodes that are translated.
  const english =
    lang === 'en' || wanted.episodes.every((episode) => !isPlaceholder(episode.name) && episode.overview)
      ? undefined
      : await load('en-US')
  const fallback = new Map((english?.episodes ?? []).map((episode) => [episode.episode_number, episode]))
  return new Map(
    wanted.episodes.map((episode) => {
      const other = fallback.get(episode.episode_number)
      return [
        episode.episode_number,
        {
          name: isPlaceholder(episode.name) ? other?.name : episode.name,
          overview: episode.overview || other?.overview,
        },
      ]
    }),
  )
}
