import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The browser is often on another machine, so the app talks to Jellyfin through
// this same origin. Point JELLYFIN_URL elsewhere when the server is not local.
const jellyfin = process.env.JELLYFIN_URL ?? 'http://localhost:8096'

// Trailers only: Jellyfin 12.4 stopped fetching them, so the app asks TMDb itself.
const tmdb = 'https://api.themoviedb.org/3'

const proxy = {
  '/jellyfin': { target: jellyfin, changeOrigin: true, rewrite: (path: string) => path.replace(/^\/jellyfin/, '') },
  '/tmdb': { target: tmdb, changeOrigin: true, rewrite: (path: string) => path.replace(/^\/tmdb/, '') },
}

export default defineConfig({
  plugins: [react()],
  server: { host: true, port: 5199, proxy },
  preview: { host: true, port: 5199, proxy },
})
