import { describe, expect, it } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { AppProvider } from './AppContext'
import { APP_BUILD_INFO } from './buildInfo'
import { AssistantPanel } from './components/AssistantPanel'
import { SettingsView } from './components/SettingsView'
import { DEFAULT_VERIFIED_EMERGENCY_DIRECTORY } from './emergencyDirectory'
import { GpsDiagnosticsController } from './gpsDiagnostics'
import { UNAVAILABLE_BROWSER_SNAPSHOT } from './satelliteDiagnostics'
import { DEFAULT_SERVICE_LAYERS, QUICK_SERVICE_GROUPS, SERVICE_LAYER_KEYS } from './serviceLayersCatalog'
import { deterministicIntentRuleRouter, extractStructuredArgs } from './localAiClient'
import { executeValidatedTool, type ToolRuntimeState } from './assistantTools'
import { OfflinePlaceSearchIndex } from './offlineSearch'

function buildMockToolCtx(withPlace = true): ToolRuntimeState {
  const samplePlaces = withPlace
    ? [
        {
          placeId: 'osm:hospital:1',
          sourceRecordId: 'node/1001',
          sourceProvider: 'OpenStreetMap',
          name: 'Gauhati Medical College Hospital',
          localName: null,
          altNames: [],
          category: 'emergency' as const,
          subcategory: 'hospital',
          lon: 91.771,
          lat: 26.153,
          address: 'GS Road, Guwahati',
          district: 'Kamrup Metropolitan',
          state: 'Assam',
          phone: null,
          phoneVerifiedType: null,
          website: null,
          openingHours: null,
          services: ['emergency'],
          vehicleAccessibility: 'road_car',
          roadAssociation: 'GS Road',
          lastSourceUpdate: '2026-01-01',
          dataConfidence: 'high',
          sourceLicense: 'ODbL',
          sourceReference: 'osm:node/1001',
        },
        {
          placeId: 'osm:fuel:2',
          sourceRecordId: 'node/1002',
          sourceProvider: 'OpenStreetMap',
          name: 'IOCL Jorabat Petrol Pump',
          localName: null,
          altNames: [],
          category: 'vehicle' as const,
          subcategory: 'fuel',
          lon: 91.872,
          lat: 26.071,
          address: 'NH-27, Jorabat',
          district: 'Kamrup Metropolitan',
          state: 'Assam',
          phone: null,
          phoneVerifiedType: null,
          website: null,
          openingHours: null,
          services: ['petrol', 'diesel'],
          vehicleAccessibility: 'truck_accessible',
          roadAssociation: 'NH-27',
          lastSourceUpdate: '2026-01-01',
          dataConfidence: 'high',
          sourceLicense: 'ODbL',
          sourceReference: 'osm:node/1002',
        },
      ]
    : []
  const idx = new OfflinePlaceSearchIndex(samplePlaces)
  return {
    origin: 'Guwahati',
    destination: 'Shillong',
    connectivityMode: 'OFFLINE',
    status: null,
    route: null,
    offlineRoute: null,
    activeRouteEdges: [],
    graphIndex: null,
    placesIndex: idx,
    placesStatus: withPlace ? 'ready' : 'missing',
    emergencyDirectory: DEFAULT_VERIFIED_EMERGENCY_DIRECTORY,
    gpsState: new GpsDiagnosticsController().snapshot(),
    matchedState: null,
    navigating: false,
    navProgress: null,
    steps: [
      {
        id: 'step-1',
        routeRevision: 1,
        index: 0,
        kind: 'turn_left',
        instruction: 'Turn left onto NH-6 toward Shillong',
        roadName: 'NH-6',
        hasExplicitRoadName: true,
        startPosition: [91.74, 26.14],
        endPosition: [91.78, 26.11],
        edgeIds: [1],
        distanceFromOriginM: 0,
        cumulativeRouteDistanceM: 450,
        distanceM: 450,
        etaSec: 45,
        maneuverPoint: [91.78, 26.11],
        startEdgeIndex: 0,
        endEdgeIndex: 1,
        completionCondition: 'Distance < 45 m',
        announcementState: 'none',
        junctionGeometry: {
          inBearingDeg: 180,
          outBearingDeg: 90,
          intersectingBearingsDeg: [0, 270],
          isRoundabout: false,
          roundaboutExit: null,
          bridge: false,
          tunnel: false,
          highwayType: 'trunk',
        },
        landmarkHint: null,
        manualLandmarkConfirmedAtMs: null,
        trafficControl: 'traffic_signals',
      },
    ],
    readiness: null,
    satelliteSnapshot: UNAVAILABLE_BROWSER_SNAPSHOT,
    regions: [],
    loadedRegion: 'ner-all',
    corridorWeather: null,
  }
}

describe('V6.1 Regression Gate (Failing Before Fix -> Passing After Fix)', () => {
  it('exposes V6.1 application build revision >= 6.1.0 and Settings About telemetry', () => {
    expect(Number(APP_BUILD_INFO.version.split('.')[0])).toBeGreaterThanOrEqual(6)
    render(
      <AppProvider>
        <SettingsView onOpenOnboarding={() => {}} />
      </AppProvider>,
    )
    expect(screen.getAllByText(/6\.2\.1/).length).toBeGreaterThanOrEqual(1)
  })

  it('defines all 18 individually selectable essential-service & signal map layers plus quick groups', () => {
    const required18 = [
      'hospital',
      'clinic',
      'pharmacy',
      'fuel',
      'charging_station',
      'telephone',
      'emergency_phone',
      'police',
      'fire_station',
      'ambulance_station',
      'restaurant',
      'hotel',
      'car_repair',
      'tyres',
      'toilets',
      'drinking_water',
      'rest_area',
      'traffic_signals',
    ] as const
    expect(SERVICE_LAYER_KEYS).toHaveLength(18)
    for (const k of required18) {
      expect(k in DEFAULT_SERVICE_LAYERS).toBe(true)
    }
    expect(QUICK_SERVICE_GROUPS.map((g) => g.id)).toEqual(
      expect.arrayContaining(['hospitals', 'fuel', 'emergency', 'phone', 'food', 'stay', 'repair']),
    )
  })

  it('routes map-display queries with explicit layer activation & junction preview hints', async () => {
    const rHosp = deterministicIntentRuleRouter('Show hospitals on my map')
    expect(rHosp.args.showOnMap).toBe(true)
    expect(rHosp.args.subcategories).toContain('hospital')

    const rFuel = deterministicIntentRuleRouter('Show fuel stations on my route')
    expect(rFuel.intent).toBe('search_along_route')
    expect(rFuel.args.aheadOnly).toBe(true)
    expect(rFuel.args.subcategories).toContain('fuel')

    const rTel = extractStructuredArgs('Show emergency telephone locations', null)
    expect(rTel.subcategories).toEqual(expect.arrayContaining(['telephone', 'emergency_phone']))

    const rJunc = deterministicIntentRuleRouter('Show the next junction')
    expect(rJunc.intent).toBe('get_next_maneuver')
    expect(rJunc.args.showJunctionPreview).toBe(true)

    const ctx = buildMockToolCtx(true)
    const hospOut = await executeValidatedTool({ tool: 'search_nearby_services', args: rHosp.args }, ctx)
    expect(hospOut.ok).toBe(true)
    expect(hospOut.mapLayerHint?.layers).toContain('hospital')

    const juncOut = await executeValidatedTool({ tool: 'get_next_maneuver', args: rJunc.args }, ctx)
    expect(juncOut.ok).toBe(true)
    expect(juncOut.openJunctionPreview).toBe(true)

    const missingOut = await executeValidatedTool({ tool: 'search_nearby_services', args: rHosp.args }, buildMockToolCtx(false))
    expect(missingOut.ok).toBe(false)
    expect(missingOut.summary).toContain('Service data not installed.')
  })

  it('renders Assistant 6-row capability readiness matrix and Install offline AI action', () => {
    render(
      <AppProvider>
        <AssistantPanel open onClose={() => {}} />
      </AppProvider>,
    )
    expect(screen.getByTestId('install-offline-ai-btn')).toBeTruthy()
    fireEvent.click(screen.getByText(/AI readiness:/))
    const matrix = screen.getByTestId('ai-readiness-matrix')
    expect(matrix.textContent).toContain('Essential-service data')
    expect(matrix.textContent).toContain('Offline search')
    expect(matrix.textContent).toContain('Lightweight AI assistant')
    expect(matrix.textContent).toContain('Conversational AI model')
    expect(matrix.textContent).toContain('Voice recognition')
    expect(matrix.textContent).toContain('Offline voice output')
  })
})
