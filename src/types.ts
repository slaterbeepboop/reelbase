export type UserData = {
  Played?: boolean
  PlaybackPositionTicks?: number
  PlayedPercentage?: number
  UnplayedItemCount?: number
  IsFavorite?: boolean
}

export type Person = { Name: string; Role?: string; Type?: string }

/** Subset of a Jellyfin BaseItemDto that this app renders. */
export type Item = {
  Id: string
  Name: string
  Type: 'Movie' | 'Series' | 'Episode'
  Overview?: string
  ProductionYear?: number
  RunTimeTicks?: number
  Genres?: string[]
  ProductionLocations?: string[]
  OfficialRating?: string
  CommunityRating?: number
  Status?: string
  ChildCount?: number
  /** Episodes under a series, counted recursively by the server. */
  RecursiveItemCount?: number
  SeriesName?: string
  ParentIndexNumber?: number
  IndexNumber?: number
  ImageTags?: { Primary?: string }
  BackdropImageTags?: string[]
  Studios?: { Name: string }[]
  People?: Person[]
  Taglines?: string[]
  ProviderIds?: Record<string, string>
  /** Server-side file or folder path; used to spot the anime library. */
  Path?: string
  UserData?: UserData
}

/**
 * A title from the outside catalogue (TMDb, AniDB) that may or may not be on disk.
 * Availability is a property of the entry, never a separate list.
 */
export type CatalogEntry = {
  /** Stable identity, derived from the preferred provider id. */
  key: string
  name: string
  type: 'Movie' | 'Series'
  year?: number
  imageUrl?: string
  overview?: string
  providerIds: Record<string, string>
  source: string
  anime: boolean
  availability: 'available' | 'missing'
  localId?: string
  /** The matching library item, so a catalogue card can still play and show progress. */
  localItem?: Item
}

export type Session =
  | {
      kind: 'jellyfin'
      /** API address the app calls, possibly a same-origin proxy such as /jellyfin. */
      base: string
      /** Address a human opens in a browser to play. */
      publicUrl: string
      token: string
      userId: string
      userName: string
      /** Optional: TMDb key, needed for trailers. Jellyfin no longer fetches them. */
      tmdbApiKey?: string
    }
  | { kind: 'offline' }
