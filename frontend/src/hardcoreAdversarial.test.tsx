import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { GpsDiagnosticsController } from './gpsDiagnostics'
import type { OfflineGraphPack } from './offlineRouter'
import {
  canonicalPackPayload,
  clearDownloadCheckpoint,
  deleteRegionPack,
  downloadRegionalOfflineBundle,
  loadDownloadCheckpoint,
  loadRegionPack,
  runOfflineReadinessCheck,
  saveVerifiedRegionPack,
  sha256Hex,
  VERSIONED_TILE_CACHE_PREFIX,
} from './offlineStorage'
import { offlineDownloadManager } from './offlineDownloadManager'
import {
  parseAndroidCompanionDiagnosticJson,
  UNAVAILABLE_BROWSER_SNAPSHOT,
} from './satelliteDiagnostics'
import { SatelliteSkyPlot } from './components/SatelliteSkyPlot'
import { ThemeProvider, useTheme } from './theme/ThemeProvider'

async function buildSignedTestPack(
  region = 'sikkim',
  generation = 6,
  revision = 1,
): Promise<OfflineGraphPack> {
  const pack: OfflineGraphPack = {
    version: '1.0',
    region,
    generation,
    revision,
    bounds: [88.0, 27.0, 89.0, 28.1],
    generated_at: '2026-11-27T00:00:00Z',
    valid_until: '2026-12-05T00:00:00Z',
    sha256: '',
    node_count: 2,
    edge_count: 1,
    nodes: [
      [1, 88.6138, 27.3314],
      [2, 88.58, 27.2],
    ],
    edges: [
      [101, 1, 2, 16500, 32, 0.25, 0.08, 0.1, false, false, false, true, 120, 4.5, 1001, 'Gangtok-Singtam', 'NH-10', 'nh10-sk-1', null],
    ],
    turn_restrictions: [],
  }
  pack.sha256 = await sha256Hex(canonicalPackPayload(pack))
  return pack
}

function stubCacheStorage() {
  const store = new Map<string, Map<string, Response>>()
  vi.stubGlobal('caches', {
    keys: async () => Array.from(store.keys()),
    has: async (n: string) => store.has(n),
    delete: async (n: string) => store.delete(n),
    open: async (n: string) => {
      if (!store.has(n)) store.set(n, new Map())
      const bucket = store.get(n)!
      return {
        match: async (k: string) => bucket.get(k),
        put: async (k: string, r: Response) => {
          bucket.set(k, r)
        },
      }
    },
  })
  return store
}

describe('Hardcore Offline Downloader & GNSS Adversarial Suites (Sections 30 & 31)', () => {
  beforeEach(async () => {
    localStorage.clear()
    for (const r of ['sikkim', 'meghalaya']) {
      clearDownloadCheckpoint(r)
      await deleteRegionPack(r).catch(() => undefined)
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    cleanup()
  })

  it('rejects corrupted graph SHA-256 and captive-portal HTML tile without erasing working pack', async () => {
    const working = await buildSignedTestPack('sikkim', 5, 1)
    await saveVerifiedRegionPack(working, 2, 20000, `${VERSIONED_TILE_CACHE_PREFIX}5-sikkim-r1`)
    stubCacheStorage()

    // Case 1: Tampered graph SHA-256
    const tampered = { ...(await buildSignedTestPack('sikkim', 6, 2)), node_count: 99 }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/offline-tiles')) {
          return new Response(
            JSON.stringify({
              generation: 6,
              region: 'sikkim',
              bounds: [88, 27, 89, 28.1],
              urls: ['/api/v1/tiles/7/95/53.pbf'],
              estimated_bytes: 12000,
            }),
            { status: 200 },
          )
        }
        return new Response(JSON.stringify(tampered), { status: 200 })
      }),
    )

    await expect(downloadRegionalOfflineBundle('sikkim')).rejects.toThrow(/integrity|sha/i)
    expect((await loadRegionPack('sikkim'))?.meta.generation).toBe(5)

    // Case 2: Captive-portal text/html tile payload returned with HTTP 200
    const cleanNext = await buildSignedTestPack('sikkim', 6, 3)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/offline-tiles')) {
          return new Response(
            JSON.stringify({
              generation: 6,
              region: 'sikkim',
              bounds: [88, 27, 89, 28.1],
              urls: ['/api/v1/tiles/7/95/53.pbf'],
              estimated_bytes: 12000,
            }),
            { status: 200 },
          )
        }
        if (url.includes('/offline-graph')) {
          return new Response(JSON.stringify(cleanNext), { status: 200 })
        }
        return new Response('<html>Portal login</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })
      }),
    )

    await expect(
      downloadRegionalOfflineBundle('sikkim', { maxTransientRetries: 0 }),
    ).rejects.toThrow()
    // Prior valid pack must survive intact
    expect((await loadRegionPack('sikkim'))?.meta.generation).toBe(5)
  })

  it('recovers from 50% interruption, pause/resume checkpoint reload, and insufficient quota', async () => {
    stubCacheStorage()
    const sikkimPack = await buildSignedTestPack('sikkim', 6, 1)

    // Low quota check rejects cleanly before wiping anything
    vi.stubGlobal('navigator', {
      storage: {
        estimate: async () => ({ quota: 1_000_000, usage: 900_000 }), // 100 KB left
        persist: async () => false, // denied persist permission handled gracefully
      },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            generation: 6,
            region: 'sikkim',
            bounds: [88, 27, 89, 28.1],
            urls: ['/api/v1/tiles/7/95/53.pbf'],
            estimated_bytes: 50_000_000,
          }),
          { status: 200 },
        ),
      ),
    )

    await expect(downloadRegionalOfflineBundle('sikkim')).rejects.toThrow(/Insufficient offline storage/i)

    // Restore plenty of storage and simulate 10-tile download paused cleanly after 50%
    vi.stubGlobal('navigator', {
      storage: {
        estimate: async () => ({ quota: 5_000_000_000, usage: 100_000 }),
        persist: async () => false,
      },
    })

    const urls = Array.from({ length: 10 }, (_, i) => `/api/v1/tiles/7/95/${50 + i}.pbf`)
    let abortOnSixth = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
        if (url.includes('/offline-tiles')) {
          return new Response(
            JSON.stringify({
              generation: 6,
              region: 'sikkim',
              bounds: [88, 27, 89, 28.1],
              urls,
              estimated_bytes: 100_000,
            }),
            { status: 200 },
          )
        }
        if (url.includes('/offline-graph')) {
          return new Response(JSON.stringify(sikkimPack), { status: 200 })
        }
        if (abortOnSixth && url.includes('/55.pbf')) {
          offlineDownloadManager.pause('sikkim')
          throw new DOMException('Aborted by pause', 'AbortError')
        }
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'Content-Type': 'application/x-protobuf' },
        })
      }),
    )

    await expect(offlineDownloadManager.startOrResume('sikkim')).rejects.toThrow()
    expect(offlineDownloadManager.getJob('sikkim')?.status).toBe('paused')
    const ckpt = loadDownloadCheckpoint('sikkim')
    expect(ckpt).not.toBeNull()
    expect(ckpt!.completedUrls.length).toBeGreaterThanOrEqual(4)

    // Simulate reload hydration and finish remaining tiles without refetching already saved ones
    abortOnSixth = false
    const resumedMeta = await offlineDownloadManager.startOrResume('sikkim')
    expect(resumedMeta.tileCount).toBe(10)
    expect(loadDownloadCheckpoint('sikkim')).toBeNull()

    const readiness = await runOfflineReadinessCheck({ generation: 6 })
    expect(readiness.status).toBe('ready')
    expect(readiness.routingAvailable).toBe(true)
  })

  it('handles permission revoke, GPS jumps, sleep recovery, theme switches, and corrupt companion JSON', () => {
    let errorCb: ((err: { code: number; message: string }) => void) | null = null
    let watchCounter = 0
    vi.stubGlobal('navigator', {
      geolocation: {
        watchPosition: vi.fn((_ok, err) => {
          watchCounter += 1
          errorCb = err
          return watchCounter
        }),
        clearWatch: vi.fn(),
      },
    })

    const ctrl = new GpsDiagnosticsController()
    ctrl.start()
    const t0 = 1_795_000_000_000

    // Fresh fix accepted
    const f1 = ctrl.ingestRawPosition({ lon: 91.7458, lat: 26.1445, accuracyM: 12, speedMps: 5, timestampMs: t0 }, t0)
    expect(f1?.quality).toBe('good')

    // Impossible speed jump (> 95 m/s over 1s) rejected cleanly
    const jump = ctrl.ingestRawPosition({ lon: 92.5, lat: 27.0, accuracyM: 15, timestampMs: t0 + 1000 }, t0 + 1000)
    expect(jump).toBeNull()
    expect(ctrl.snapshot(t0 + 1000).rejectedCount).toBe(1)

    // Poor accuracy (> 150 m) flagged honestly
    const poor = ctrl.ingestRawPosition({ lon: 91.7462, lat: 26.1448, accuracyM: 220, timestampMs: t0 + 12_000 }, t0 + 12_000)
    expect(poor?.quality).toBe('poor')

    // Stale fix (> 20s old) flagged honestly
    expect(ctrl.snapshot(t0 + 40_000).latestFix?.quality).toBe('stale')

    // Device wake / sleep recovery (dt > 60s gap allows legitimate new coordinate)
    const wake = ctrl.ingestRawPosition({ lon: 91.88, lat: 25.57, accuracyM: 10, timestampMs: t0 + 180_000 }, t0 + 180_000)
    expect(wake?.quality).toBe('good')

    // Repeated theme switches preserve active watch state cleanly
    function ToggleProbe() {
      const { setPreference, resolvedTheme } = useTheme()
      return (
        <button type="button" onClick={() => setPreference(resolvedTheme === 'dark' ? 'light' : 'dark')}>
          Flip
        </button>
      )
    }
    render(
      <ThemeProvider>
        <ToggleProbe />
        <SatelliteSkyPlot satellites={UNAVAILABLE_BROWSER_SNAPSHOT.satellites} unavailableMessage={UNAVAILABLE_BROWSER_SNAPSHOT.notes} />
      </ThemeProvider>,
    )
    const btn = screen.getByText('Flip')
    for (let i = 0; i < 6; i += 1) fireEvent.click(btn)
    expect(ctrl.snapshot(t0 + 181_000).watching).toBe(true)

    // Permission revoked mid-session stops watch immediately
    expect(errorCb).not.toBeNull()
    errorCb!({ code: 1, message: 'User denied Geolocation' })
    expect(ctrl.snapshot().permission).toBe('denied')
    expect(ctrl.snapshot().watching).toBe(false)

    // Invalid satellite elevation/azimuth entries ignored safely without crashing sky plot
    const partial = parseAndroidCompanionDiagnosticJson(
      JSON.stringify({
        exportedAt: '2026-11-27T12:00:00Z',
        nativeGnss: {
          satellites: [
            { svid: 99, constellation: 'GPS', azimuthDeg: 100, elevationDeg: 145, usedInFix: true }, // invalid el > 90
            { svid: 11, constellation: 'QZSS', azimuthDeg: 88, elevationDeg: 61, cn0DbHz: 31.2, usedInFix: true },
          ],
        },
      }),
    )
    expect(partial.satellites).toHaveLength(1)
    expect(partial.satellites[0].constellation).toBe('QZSS')
  })
})
