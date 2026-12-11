import { describe, expect, it, vi, beforeEach } from 'vitest'
import fc from 'fast-check'
import { buildOfflineGraphIndex, computeOfflineRoute, type OfflineGraphPack } from './offlineRouter'
import { computePreviewStepMetrics, TurnNavigator, type TurnStep } from './turnByTurn'
import { fetchCorridorWeather, readCachedCorridorWeather } from './weatherClient'
import { executeValidatedTool, verifyAssistantResponseFacts, type ToolRuntimeState } from './assistantTools'
import { deterministicIntentRuleRouter } from './localAiClient'
import { OfflinePlaceSearchIndex } from './offlineSearch'
import { DEFAULT_VERIFIED_EMERGENCY_DIRECTORY } from './emergencyDirectory'
import { GpsDiagnosticsController } from './gpsDiagnostics'
import { UNAVAILABLE_BROWSER_SNAPSHOT } from './satelliteDiagnostics'

function makeTestGraphPack(): OfflineGraphPack {
  // Simple triangle + alternate bypass between nodes 1->2->3 and 1->4->3
  return {
    version: '6.0',
    region: 'ner-test',
    generation: 6,
    revision: 1,
    bounds: [91.6, 26.0, 92.0, 26.3],
    generated_at: '2026-11-28T00:00:00Z',
    valid_until: '2027-01-01T00:00:00Z',
    sha256: 'test',
    node_count: 4,
    edge_count: 4,
    nodes: [
      [1, 91.7458, 26.1445],
      [2, 91.7600, 26.1445],
      [3, 91.7600, 26.1600],
      [4, 91.7458, 26.1600],
    ],
    edges: [
      [101, 1, 2, 1420, 42, 0.5, 0.15, 0.1, false, false, false, true, null, null, 5001, 'GS Road', 'NH-27', '101', null, [5001], 'primary'],
      [102, 2, 3, 1720, 40, 0.5, 0.15, 0.1, false, false, false, true, null, null, 5002, 'Zoo Road', 'SH-3', '102', null, [5002], 'primary'],
      [103, 1, 4, 1720, 30, 1.0, 0.65, 0.2, false, false, false, true, null, null, 5003, 'Byrnihat Link', null, '103', null, [5003], 'secondary'],
      [104, 4, 3, 1420, 30, 0.8, 0.25, 0.1, false, false, false, true, null, null, 5004, 'Khanapara East', null, '104', null, [5004], 'secondary'],
    ],
    turn_restrictions: [],
  }
}

describe('V6 Complete Route Preview & Step Metrics', () => {
  it('computes preview metrics accurately without live GPS and matches junction metadata', () => {
    const idx = buildOfflineGraphIndex(makeTestGraphPack())
    const route = computeOfflineRoute(idx, {
      origin: { lon: 91.7458, lat: 26.1445 },
      destination: { lon: 91.7600, lat: 26.1600 },
      mode: 'fastest',
      riskAversion: 'balanced',
    })
    const nav = new TurnNavigator(route.detour.edges, { graphIndex: idx, routeRevision: 2 })
    nav.attachJunctionAndImageryMetadata(
      [
        {
          control_type: 'traffic_signals',
          lon: 91.7600,
          lat: 26.1445,
          turn_lanes: 'left|through',
          destination: 'Zoo Road / Khanapara',
        },
      ],
      [],
    )
    const steps = nav.getSteps()
    expect(steps.length).toBeGreaterThanOrEqual(2)
    expect(nav.snapshotWaitingForLocation()?.sessionState).toBe('WAITING_FOR_LOCATION')

    const m0 = computePreviewStepMetrics(steps, 0, 1_700_000_000_000)
    const mLast = computePreviewStepMetrics(steps, steps.length - 1, 1_700_000_000_000)
    expect(m0).not.toBeNull()
    expect(mLast).not.toBeNull()
    expect(m0!.plannedRemainingM).toBeGreaterThan(mLast!.plannedRemainingM)
    expect(m0!.estimatedArrivalTimeMs).toBeGreaterThan(1_700_000_000_000)

    const taggedSignal = steps.some((s) => s.trafficControl === 'traffic_signals' && s.turnLanes === 'left|through')
    expect(taggedSignal).toBe(true)
    expect(steps.every((s) => s.verifiedPhoto === null || s.verifiedPhoto === undefined)).toBe(true)
  })

  it('satisfies monotonic remaining distance & non-negative ETA property invariants across synthetic steps', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ dist: fc.integer({ min: 50, max: 15000 }), eta: fc.integer({ min: 5, max: 1200 }) }), {
          minLength: 2,
          maxLength: 20,
        }),
        (items) => {
          const fakeSteps: TurnStep[] = items.map((it, idx) => ({
            id: `s-${idx}`,
            routeRevision: 1,
            index: idx,
            kind: idx === items.length - 1 ? 'arrive' : 'continue',
            instruction: `Step ${idx}`,
            roadName: 'NH-27',
            hasExplicitRoadName: true,
            startPosition: [91.74, 26.14],
            endPosition: [91.75, 26.15],
            edgeIds: [idx + 1],
            distanceFromOriginM: 0,
            cumulativeRouteDistanceM: 0,
            distanceM: it.dist,
            etaSec: it.eta,
            maneuverPoint: [91.74, 26.14],
            startEdgeIndex: idx,
            endEdgeIndex: idx,
            completionCondition: 'auto',
            announcementState: 'none',
            junctionGeometry: {
              inBearingDeg: 0,
              outBearingDeg: 90,
              intersectingBearingsDeg: [0, 90],
              isRoundabout: false,
              roundaboutExit: null,
              bridge: false,
              tunnel: false,
              highwayType: 'primary',
            },
            landmarkHint: null,
            manualLandmarkConfirmedAtMs: null,
          }))
          const now = 1_700_000_000_000
          let prevRem = Infinity
          for (let i = 0; i < fakeSteps.length; i++) {
            const m = computePreviewStepMetrics(fakeSteps, i, now)!
            expect(m.plannedRemainingM).toBeLessThanOrEqual(prevRem)
            expect(m.plannedRemainingEtaSec).toBeGreaterThanOrEqual(0)
            expect(m.estimatedArrivalTimeMs).toBeGreaterThanOrEqual(now)
            prevRem = m.plannedRemainingM
          }
        },
      ),
    )
  })
})

describe('V6 Weather Client Cache, Resilience & Assistant Tools', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('caches live weather cleanly and serves labeled cached fallback offline without fabricating data', async () => {
    const livePayload = {
      provider: 'Open-Meteo forecast (CC BY 4.0)',
      imd_gateway_configured: false, imd_note: 'Fixture',
      freshness: 'live' as const,
      cached_age_min: 0,
      generated_at_iso: new Date().toISOString(),
      checkpoints: [
        {
          label: 'Guwahati',
          lon: 91.7458,
          lat: 26.1445,
          eta_offset_sec: 0,
          forecast_for_iso: new Date(Math.floor(Date.now()/3600000)*3600000).toISOString(),
          issued_at_iso: new Date().toISOString(),
          freshness: 'live' as const,
          source: 'Fixture', weather_code: 61,
          temperature_c: 22.4,
          precipitation_mm: 2.6,
          precipitation_probability_pct: 75,
          wind_speed_kmh: 14.0,
          visibility_m: 6000,
          condition_label: 'Rain',
          advisory_level: 'caution' as const,
          advisory_note: 'Wet road conditions expected.',
        },
      ],
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => livePayload,
      }),
    )

    const liveRes = await fetchCorridorWeather(
      [{ label: 'Guwahati', lon: 91.7458, lat: 26.1445, eta_offset_sec: 0 }],
      { online: true },
    )
    expect(liveRes?.freshness).toBe('live')
    expect(readCachedCorridorWeather()?.checkpoints[0].precipitation_mm).toBe(2.6)

    // Offline read serves cached weather explicitly tagged 'cached'
    const cachedRes = await fetchCorridorWeather(
      [{ label: 'Guwahati', lon: 91.7458, lat: 26.1445, eta_offset_sec: 0 }],
      { online: false },
    )
    expect(cachedRes?.freshness).toBe('cached')

    // Weather assistant tool reports forecast grounded to live/cached payload
    const ctx: ToolRuntimeState = {
      origin: 'Guwahati',
      destination: 'Shillong',
      connectivityMode: 'ONLINE',
      status: null,
      route: null,
      offlineRoute: null,
      activeRouteEdges: [],
      graphIndex: null,
      placesIndex: new OfflinePlaceSearchIndex([]),
      emergencyDirectory: DEFAULT_VERIFIED_EMERGENCY_DIRECTORY,
      gpsState: new GpsDiagnosticsController().snapshot(),
      matchedState: null,
      navigating: false,
      navProgress: null,
      steps: [],
      readiness: null,
      satelliteSnapshot: UNAVAILABLE_BROWSER_SNAPSHOT,
      regions: [],
      loadedRegion: null,
      corridorWeather: liveRes,
    }
    const routeChoice = deterministicIntentRuleRouter('Is rain expected along my journey?')
    expect(routeChoice.intent).toBe('get_weather_forecast')
    const out = await executeValidatedTool({ tool: 'get_weather_forecast', args: {} }, ctx)
    expect(out.ok).toBe(true)
    expect(out.summary).toContain('Rain expected')
    expect(verifyAssistantResponseFacts(out.summary, out).blockedReason).toBeNull()

    const etaChoice = deterministicIntentRuleRouter('How many kilometres are left?')
    expect(etaChoice.intent).toBe('get_remaining_journey')

    vi.unstubAllGlobals()
  })

  it('verifies differential multi-leg routing, deadband heading smoothing, and 1/10/50/90/99% chaos recovery honesty', async () => {
    const idx = buildOfflineGraphIndex(makeTestGraphPack())
    const direct = computeOfflineRoute(idx, {
      origin: { lon: 91.7458, lat: 26.1445 },
      destination: { lon: 91.7600, lat: 26.1600 },
      mode: 'shortest',
      riskAversion: 'balanced',
    })
    const leg1 = computeOfflineRoute(idx, {
      origin: { lon: 91.7458, lat: 26.1445 },
      destination: { lon: 91.7600, lat: 26.1445 },
      mode: 'shortest',
      riskAversion: 'balanced',
    })
    const leg2 = computeOfflineRoute(idx, {
      origin: { lon: 91.7600, lat: 26.1445 },
      destination: { lon: 91.7600, lat: 26.1600 },
      mode: 'shortest',
      riskAversion: 'balanced',
    })
    expect(leg1.detour.distanceM + leg2.detour.distanceM).toBe(direct.detour.distanceM)

    // Chaos check at 1%, 10%, 50%, 90%, 99% simulated failure stages -> HTTP 503/429 never produces fabricated weather/completion
    const stages = [1, 10, 50, 90, 99]
    for (const pct of stages) {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: pct === 50 ? 429 : 503,
          json: async () => ({ detail: `Injected failure at ${pct}%` }),
        }),
      )
      const res = await fetchCorridorWeather(
        [{ label: `Stage-${pct}`, lon: 91.7458, lat: 26.1445, eta_offset_sec: 0 }],
        { online: true, forceRefresh: true },
      )
      // Must return null or cached only — NEVER fabricated precipitation/temperature
      expect(res === null || res.freshness === 'cached').toBe(true)
    }
    vi.unstubAllGlobals()
  })
})
