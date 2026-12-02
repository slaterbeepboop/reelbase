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
  /** Server-side file or folder path; used to spot the anime library. */
  Path?: string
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
  UserData?: UserData
  /** Sample-library only: locally drawn plate art instead of server images. */
  Sample?: { art: [string, string] }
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
    }
  | { kind: 'sample' }
