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
  parseRetryAfterMs,
  runOfflineReadinessCheck,
  saveVerifiedRegionPack,
  sha256Hex,
  VERSIONED_TILE_CACHE_PREFIX,
} from './offlineStorage'
import { offlineDownloadManager } from './offlineDownloadManager'
import { parseCoordinateQuery, searchPlaces } from './placeSearch'
import { parseAndroidCompanionDiagnosticJson } from './satelliteDiagnostics'
import { SatelliteSkyPlot } from './components/SatelliteSkyPlot'
import { ThemeProvider, useTheme } from './theme/ThemeProvider'

async function buildSignedPack(region = 'assam', generation = 6, revision = 10): Promise<OfflineGraphPack> {
  const pack: OfflineGraphPack = {
    version: '1.0',
    region,
    generation,
    revision,
    bounds: [89.65, 24.1, 96.05, 28.0],
    generated_at: '2026-11-27T00:00:00Z',
    valid_until: '2026-12-05T00:00:00Z',
    sha256: '',
    node_count: 1,
    edge_count: 0,
    nodes: [[1, 91.7458, 26.1445]],
    edges: [],
    turn_restrictions: [],
  }
  pack.sha256 = await sha256Hex(canonicalPackPayload(pack))
  return pack
}

describe('Classic Premium Navigation & Resumable Offline Engine', () => {
  beforeEach(async () => {
    localStorage.clear()
    clearDownloadCheckpoint('assam')
    await deleteRegionPack('assam').catch(() => undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    cleanup()
  })

  it('recovers from HTTP 429 & 503 with Retry-After, resumes preserved tiles, and preserves valid active pack on failure', async () => {
    const prevPack = await buildSignedPack('assam', 5, 1)
    await saveVerifiedRegionPack(prevPack, 1, 14000, `${VERSIONED_TILE_CACHE_PREFIX}5-assam-r1-prev`)

    const nextPack = await buildSignedPack('assam', 6, 2)
    const manifest = {
      generation: 6,
      region: 'assam',
      bounds: [89.65, 24.1, 96.05, 28.0],
      urls: ['/api/v1/tiles/7/96/54.pbf', '/api/v1/tiles/7/96/55.pbf'],
      estimated_bytes: 28000,
    }

    const cacheStore = new Map<string, Map<string, Response>>()
    vi.stubGlobal('caches', {
      keys: async () => Array.from(cacheStore.keys()),
      has: async (name: string) => cacheStore.has(name),
      delete: async (name: string) => cacheStore.delete(name),
      open: async (name: string) => {
        if (!cacheStore.has(name)) cacheStore.set(name, new Map())
        const m = cacheStore.get(name)!
        return {
          match: async (k: string) => m.get(k),
          put: async (k: string, r: Response) => {
            m.set(k, r)
          },
        }
      },
    })

    let tile2Calls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/api/v1/offline-tiles')) {
          return new Response(JSON.stringify(manifest), { status: 200 })
        }
        if (url.includes('/api/v1/offline-graph')) {
          return new Response(JSON.stringify(nextPack), { status: 200 })
        }
        if (url.includes('/7/96/55.pbf')) {
          tile2Calls += 1
          if (tile2Calls === 1) {
            return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } })
          }
          if (tile2Calls === 2) {
            return new Response('unavailable', { status: 503 })
          }
        }
        return new Response(new Uint8Array([10, 20, 30]), {
          status: 200,
          headers: { 'Content-Type': 'application/x-protobuf' },
        })
      }),
    )

    expect(parseRetryAfterMs('2', 0)).toBe(2000)

    const meta = await downloadRegionalOfflineBundle('assam', {
      resumable: true,
      maxTransientRetries: 3,
    })
    expect(meta.generation).toBe(6)
    expect(meta.tileCount).toBe(2)
    expect(tile2Calls).toBe(3)
    expect(loadDownloadCheckpoint('assam')).toBeNull()
    expect((await loadRegionPack('assam'))?.meta.revision).toBe(2)

    // Duplicate concurrent download returns identical promise cleanly without duplicate network burst
    const p1 = offlineDownloadManager.startOrResume('assam')
    const p2 = offlineDownloadManager.startOrResume('assam')
    expect(p1).toBe(p2)
    await p1.catch(() => undefined)
  })

  it('rejects generation mismatch cleanly without evicting prior working pack and checks offline readiness', async () => {
    const validPrev = await buildSignedPack('assam', 5, 1)
    await saveVerifiedRegionPack(validPrev, 1, 14000)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('/api/v1/offline-tiles')) {
          return new Response(
            JSON.stringify({
              generation: 8,
              region: 'assam',
              bounds: [89.65, 24.1, 96.05, 28.0],
              urls: ['/api/v1/tiles/7/96/54.pbf'],
            }),
            { status: 200 },
          )
        }
        // Graph mismatched generation 7 vs manifest generation 8
        const staleGraph = await buildSignedPack('assam', 7, 1)
        return new Response(JSON.stringify(staleGraph), { status: 200 })
      }),
    )

    await expect(downloadRegionalOfflineBundle('assam')).rejects.toThrow(/Generation mismatch/i)
    expect((await loadRegionPack('assam'))?.meta.generation).toBe(5)

    const report = await runOfflineReadinessCheck({ generation: 6 })
    expect(report.mapsInstalled).toBe(false) // No actual tile cache was installed by this fixture
    expect(report.routingAvailable).toBe(false) // 0 edges in dummy test graph
    expect(report.generationConsistent).toBe(false)
    expect(report.updateRecommended).toBe(true)
  })

  it('suppresses stationary GPS jitter, supports pause/resume/stop, and parses Android companion satellites without fabricating browser satellites', () => {
    vi.stubGlobal('navigator', {
      geolocation: { watchPosition: vi.fn(() => 1), clearWatch: vi.fn() },
    })
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-27T10:00:00Z'))
    const ctrl = new GpsDiagnosticsController()
    ctrl.start()
    const t0 = Date.now()

    ctrl.ingestRawPosition({ lon: 91.7458, lat: 26.1445, accuracyM: 5, speedMps: 0.2, timestampMs: t0 }, t0)
    // < 2m stationary drift should NOT inflate distanceTravelledM or trackLength
    ctrl.ingestRawPosition({ lon: 91.74581, lat: 26.14451, accuracyM: 6, speedMps: 0.1, timestampMs: t0 + 2000 }, t0 + 2000)
    expect(ctrl.snapshot(t0 + 2000).trackLength).toBe(1)
    expect(ctrl.snapshot(t0 + 2000).rawObservationCount).toBe(2)

    ctrl.pause()
    expect(ctrl.snapshot(t0 + 2500).paused).toBe(true)
    ctrl.ingestRawPosition({ lon: 91.75, lat: 26.15, accuracyM: 5, speedMps: 10, timestampMs: t0 + 3000 }, t0 + 3000)
    expect(ctrl.snapshot(t0 + 3000).rawObservationCount).toBe(2) // ignored while paused

    ctrl.resume()
    ctrl.stop()
    expect(ctrl.snapshot().watching).toBe(false)

    // Android companion satellite parser with NavIC IRNSS + GPS
    const parsed = parseAndroidCompanionDiagnosticJson(
      JSON.stringify({
        exportedAt: '2026-11-27T10:05:00Z',
        lastPacket: { device_id: 'PIXEL-TEST' },
        nativeGnss: {
          ttffMs: 2400,
          rawMeasurementCount: 12,
          satellites: [
            { svid: 5, constellation: 'IRNSS', azimuthDeg: 140, elevationDeg: 52, cn0DbHz: 34.5, usedInFix: true },
            { svid: 12, constellation: 'GPS', azimuthDeg: 280, elevationDeg: 35, cn0DbHz: 29.0, usedInFix: false },
          ],
        },
      }),
    )
    expect(parsed.source).toBe('android_companion_imported')
    expect(parsed.satellites).toHaveLength(2)
    expect(parsed.satellites[0].constellation).toBe('IRNSS')
    expect(parsed.ttffMs).toBe(2400)

    expect(() => parseAndroidCompanionDiagnosticJson('{not-json')).toThrow()

    render(
      <SatelliteSkyPlot
        satellites={parsed.satellites}
      />,
    )
    expect(screen.getByRole('img', { name: /2 satellites/i })).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('persists Light/Dark/System theme without losing state and searches hubs + lat,lon coordinates', () => {
    function ThemeProbe() {
      const { preference, resolvedTheme, setPreference } = useTheme()
      return (
        <div>
          <span data-testid="pref">{preference}</span>
          <span data-testid="resolved">{resolvedTheme}</span>
          <button type="button" onClick={() => setPreference('dark')}>
            Set Dark
          </button>
        </div>
      )
    }

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    )
    fireEvent.click(screen.getByText('Set Dark'))
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(localStorage.getItem('routeshield_theme_pref')).toBe('dark')

    expect(parseCoordinateQuery('26.1445, 91.7458')).toEqual({ lat: 26.1445, lon: 91.7458 })
    expect(searchPlaces('Imphal')[0].hub).toBe('Imphal')
  })
})
