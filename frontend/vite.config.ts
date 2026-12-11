import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

function safeGitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'v6.5.1-rc'
  } catch {
    return 'v6.5.1-rc'
  }
}

const proxy = {
  '/api': { target: 'http://127.0.0.1:8000' },
  '/healthz': { target: 'http://127.0.0.1:8000' },
  '/docs': { target: 'http://127.0.0.1:8000' },
  '/redoc': { target: 'http://127.0.0.1:8000' },
  '/openapi.json': { target: 'http://127.0.0.1:8000' },
  '/ws': { target: 'ws://127.0.0.1:8000', ws: true },
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify('6.5.1'),
    __BUILD_COMMIT__: JSON.stringify(safeGitCommit()),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [react(), VitePWA({
    strategies: 'injectManifest',
    srcDir: 'src',
    filename: 'sw.ts',
    registerType: 'autoUpdate',
    injectRegister: false,
    includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png'],
    injectManifest: {
      globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff,woff2,wasm,webmanifest,json}'],
      maximumFileSizeToCacheInBytes: 32 * 1024 * 1024,
    },
    manifest: {
      name: 'RouteShield NER',
      short_name: 'RouteShield',
      description: 'Offline-capable Northeast India navigation, route hazard guidance, and emergency service discovery',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#101318',
      theme_color: '#1E3A5F',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    },
  })],
  server: { host: '127.0.0.1', proxy },
  preview: { proxy },
})
