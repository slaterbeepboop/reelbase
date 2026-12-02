import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The browser is often on another machine, so the app talks to Jellyfin through
// this same origin. Point JELLYFIN_URL elsewhere when the server is not local.
const jellyfin = process.env.JELLYFIN_URL ?? 'http://localhost:8096'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5199,
    proxy: {
      '/jellyfin': { target: jellyfin, changeOrigin: true, rewrite: (path) => path.replace(/^\/jellyfin/, '') },
    },
  },
  preview: {
    host: true,
    port: 5199,
    proxy: {
      '/jellyfin': { target: jellyfin, changeOrigin: true, rewrite: (path) => path.replace(/^\/jellyfin/, '') },
    },
  },
})
