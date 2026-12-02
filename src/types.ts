export type UserData = {
  Played?: boolean
  PlaybackPositionTicks?: number
  PlayedPercentage?: number
  UnplayedItemCount?: number
  IsFavorite?: boolean
}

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
  SeriesName?: string
  ParentIndexNumber?: number
  IndexNumber?: number
  ImageTags?: { Primary?: string }
  BackdropImageTags?: string[]
  Studios?: { Name: string }[]
  UserData?: UserData
  /** Sample-library only: locally drawn plate art instead of server images. */
  Sample?: { art: [string, string] }
}

export type Session =
  | { kind: 'jellyfin'; base: string; token: string; userId: string; userName: string }
  | { kind: 'sample' }
