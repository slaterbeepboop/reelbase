export type ServerConfig = {
  /** Where the app calls the Jellyfin API. Usually "/jellyfin", proxied by the dev server. */
  baseUrl: string
  /** The address a human opens to play something, seen from the browser. */
  publicUrl?: string
  username: string
  password: string
  /** Optional TMDb key, only needed for trailers. */
  tmdbApiKey?: string
}

/**
 * Written by scripts/install.sh next to the app. When it exists the app signs in
 * on its own, so nobody has to type the Jellyfin password into this UI.
 */
export async function loadServerConfig(): Promise<ServerConfig | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}reelbase.config.json`, { cache: 'no-store' })
    if (!res.ok) return null
    const data = (await res.json()) as Partial<ServerConfig>
    if (!data.baseUrl || !data.username) return null
    return {
      baseUrl: data.baseUrl,
      publicUrl: data.publicUrl,
      username: data.username,
      password: data.password ?? '',
      tmdbApiKey: data.tmdbApiKey,
    }
  } catch {
    return null
  }
}
