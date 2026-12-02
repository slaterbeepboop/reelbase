import type { Item } from './types'

/**
 * One title, one key, wherever it is seen. A bookmark made from the detail page and the
 * same title in search results must resolve to the same entry, so the key cannot depend
 * on which surface produced it. Provider ids win because they survive a server rebuild.
 */
const PROVIDER_ORDER = ['Tmdb', 'AniDB', 'Tvdb', 'Imdb', 'AniList']

export const normalizeName = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

export function titleKey(
  providerIds: Record<string, string> | undefined,
  name: string,
  year?: number,
  localId?: string,
): string {
  for (const provider of PROVIDER_ORDER) {
    const value = providerIds?.[provider]
    if (value) return `${provider.toLowerCase()}:${value}`
  }
  if (localId) return `item:${localId}`
  return `name:${normalizeName(name)}${year ? `-${year}` : ''}`
}

/** Fallback identity for entries saved before keys were unified. */
export const looseKey = (name: string, year?: number) => `${normalizeName(name)}|${year ?? ''}`

export const isSameTitle = (a: Item, name: string, year?: number) =>
  normalizeName(a.Name) === normalizeName(name) && (year === undefined || a.ProductionYear === year)
