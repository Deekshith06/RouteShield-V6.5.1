import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { activePack, flushReports, SYNC_TAG } from './db'
import { listStoredRegionPacks } from './offlineStorage'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>
}

const SW_REVISION = '6.5.1'

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('message', (event) => {
  const payload = event.data as { type?: string } | null
  if (payload?.type === 'SKIP_WAITING') {
    void self.skipWaiting()
  } else if (payload?.type === 'GET_SW_VERSION' && event.ports?.[0]) {
    event.ports[0].postMessage({ swRevision: SW_REVISION })
  }
})
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), {
  allowlist: [
    /^\/(?:\?.*)?$/,
    /^\/directions\/?(?:\?.*)?$/,
    /^\/field-report\/?(?:\?.*)?$/,
    /^\/field\/?(?:\?.*)?$/,
    /^\/offline-map\/?(?:\?.*)?$/,
    /^\/offline\/?(?:\?.*)?$/,
    /^\/tracking\/?(?:\?.*)?$/,
    /^\/satellites\/?(?:\?.*)?$/,
    /^\/operations\/?(?:\?.*)?$/,
    /^\/settings\/?(?:\?.*)?$/,
  ],
}))

registerRoute(({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/api/v1/tiles/'),
  async ({ request, url }) => {
    if (!url.searchParams.has('generation') && request.cache !== 'reload') {
      try {
        const pack = await activePack()
        if (pack?.urls.includes(url.pathname)) {
          const cached = await caches.match(url.pathname, { cacheName: pack.cacheName })
          if (cached) return cached
        }
        const storedPacks = await listStoredRegionPacks().catch(() => [])
        const sortedPacks = [...storedPacks].sort((a, b) => b.generation - a.generation || b.revision - a.revision)
        for (const meta of sortedPacks) {
          if (!meta.tileCacheName) continue
          const genCache = await caches.open(meta.tileCacheName)
          const genMatch = (await genCache.match(url.pathname)) || (await genCache.match(url.href))
          if (genMatch) return genMatch
        }
        const navTileCache = await caches.open('ner-tiles-v1')
        const navCached = (await navTileCache.match(url.pathname)) || (await navTileCache.match(url.href))
        if (navCached) return navCached
      } catch (error) {
        console.warn('Offline map storage could not be read.', error)
      }
    }
    try {
      return await fetch(request)
    } catch {
      return new Response('Tile unavailable', { status: 503 })
    }
  })

self.addEventListener('sync', ((event: ExtendableEvent & { tag: string }) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(flushReports().then(done => {
      if (!done) throw new Error('One or more field reports still need connectivity')
    }))
  }
}) as EventListener)
