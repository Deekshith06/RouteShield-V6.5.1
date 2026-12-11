import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Layers,
  LocateFixed,
  MapPin,
  Maximize2,
  Mountain,
  Navigation,
  PanelLeftClose,
  PanelLeftOpen,
  PhoneCall,
  Plus,
  Route,
  Truck,
  X,
} from 'lucide-react'
import { Marker } from 'react-map-gl/maplibre'
import { useAppContext, type ServiceLayerKey, type ServiceLayerScope } from '../AppContext'
import { hubNames, hubs, type Features } from '../api'
import type { EssentialPlaceRecord } from '../landmarkNavigation'
import { OperationsMap, type MapCameraActions } from '../MapCanvas'
import { nearestHubForPosition, type PlaceSearchResult } from '../placeSearch'
import { QUICK_SERVICE_GROUPS, SERVICE_LAYER_CATALOG, matchPlaceToServiceLayer } from '../serviceLayersCatalog'
import { samplePreview, splitJourney } from '../previewPlayback'
import { buildCorridorSegments, isNearCorridor, isAheadOnRoute, buildRouteProjectionIndex, distanceFromRouteM } from '../serviceGeometry'
import { Button, cn, MapBoundary, StatusTag } from '../ui'
import { AssistantPanel } from './AssistantPanel'
import { RouteSheet } from './RouteSheet'

function approxDistM(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const cos = Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180))
  const dx = (lon2 - lon1) * 111_320 * cos
  const dy = (lat2 - lat1) * 111_320
  return Math.hypot(dx, dy)
}

function bearingDeg(from: [number, number], to: [number, number]): number {
  const dy = to[1] - from[1]
  const dx = (to[0] - from[0]) * Math.cos(((from[1] + to[1]) / 2) * (Math.PI / 180))
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360
}

function edgesToFeatureCollection(edges: ReadonlyArray<{ id: number; coords: Array<[number, number]>; lengthM?: number; travelSec?: number }>): Features {
  return {
    type: 'FeatureCollection',
    features: edges
      .filter((e) => e.coords.length >= 2)
      .map((e) => ({
        type: 'Feature',
        properties: { edge_id: e.id, length_m: e.lengthM ?? null, travel_sec: e.travelSec ?? null },
        geometry: { type: 'LineString' as const, coordinates: e.coords },
      })),
  }
}

export function MapHomeView({
  cameraActionsRef,
  selectedPlace,
  assistantOpen = false,
  onCloseAssistant,
  onOpenEmergency,
  onOpenOfflineSetup,
}: {
  cameraActionsRef?: React.MutableRefObject<MapCameraActions | null>
  selectedPlace?: PlaceSearchResult | null
  assistantOpen?: boolean
  onCloseAssistant?: () => void
  onOpenEmergency?: () => void
  onOpenOfflineSetup?: () => void
}) {
  const {
    view,
    viewport,
    visibleRoads,
    roadError,
    route,
    offlineRoute,
    activeRouteEdges,
    incidents,
    historical,
    districtBoundaries,
    layers,
    setLayers,
    serviceLayers,
    serviceLayerScope,
    setServiceLayerScope,
    toggleServiceLayer,
    hideAllServiceLayers,
    restorePreviousServiceLayers,
    canRestoreServiceLayers,
    selectedMapFacility,
    setSelectedMapFacility,
    cameraMode,
    setCameraMode,
    recenterNavigationCamera,
    terrain,
    setTerrain,
    terrainActive,
    setTerrainActive,
    status,
    setViewport,
    origin,
    setOrigin,
    destination,
    setDestination,
    routingMode,
    setRoutingMode,
    fleet,
    selectedRouteKey,
    gpsController,
    gpsState,
    gpsTrack,
    followLocation,
    setFollowLocation,
    navigating,
    navigationPaused,
    startNavigation,
    steps,
    navProgress,
    previewActive,
    previewStepIndex,
    previewCursor,
    previewPlaying,
    placesIndex,
    placesStatus,
    offlineJunctions,
    junctionStatus,
    routeToCoordinates,
    addStopToCoordinates,
    cameraStateRef,
    focusedPlace,
    assistantHighlights,
    setAssistantHighlights,
  } = useAppContext()

  const localCamActions = useRef<MapCameraActions | null>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const onCameraReady = useCallback((actions: MapCameraActions) => {
    localCamActions.current = actions
    if (cameraActionsRef) cameraActionsRef.current = actions
    setCameraReady(true)
  }, [cameraActionsRef])
  const [desktopSheetOpen, setDesktopSheetOpen] = useState(true)
  const [mobileSheetState, setMobileSheetState] = useState<'collapsed' | 'half' | 'expanded' | 'dismissed'>('collapsed')
  const [layersOpen, setLayersOpen] = useState(false)
  const [copiedFacilityId, setCopiedFacilityId] = useState<string | null>(null)
  const [mapPin, setMapPin] = useState<{ lon: number; lat: number; nearest: (typeof hubNames)[number] } | null>(null)
  const lastSmoothedHeadingRef = useRef<number>(0)

  useEffect(() => {
    if (view === 'directions') {
      setDesktopSheetOpen(true)
      setMobileSheetState((prev) => (prev === 'dismissed' || prev === 'collapsed' ? 'half' : prev))
    }
  }, [view])

  useEffect(() => {
    if (selectedPlace && localCamActions.current) {
      localCamActions.current.flyTo(
        selectedPlace.lon,
        selectedPlace.lat,
        selectedPlace.category === 'coordinates' ? 12 : 9.5,
      )
      setDesktopSheetOpen(true)
    }
  }, [selectedPlace, cameraReady])

  useEffect(() => {
    if (focusedPlace && localCamActions.current) {
      localCamActions.current.flyTo(focusedPlace.lon, focusedPlace.lat, 13.5)
    }
  }, [focusedPlace, cameraReady])

  const smoothedHeadingDeg = useMemo(() => {
    const raw =
      gpsState.latestFix?.headingDeg !== null && gpsState.latestFix?.headingDeg !== undefined
        ? gpsState.latestFix.headingDeg
        : (activeRouteEdges[navProgress?.currentEdgeIndex ?? 0]?.coords.length ?? 0) >= 2
          ? bearingDeg(
              activeRouteEdges[navProgress?.currentEdgeIndex ?? 0].coords[0],
              activeRouteEdges[navProgress?.currentEdgeIndex ?? 0].coords[1],
            )
          : lastSmoothedHeadingRef.current
    const diff = Math.abs((((raw - lastSmoothedHeadingRef.current) % 360) + 540) % 360 - 180)
    if (diff >= 8) {
      lastSmoothedHeadingRef.current = raw
    }
    return lastSmoothedHeadingRef.current
  }, [activeRouteEdges, gpsState.latestFix?.headingDeg, navProgress?.currentEdgeIndex])

  const previewPosition = useMemo(() => previewActive ? samplePreview(activeRouteEdges, steps, previewCursor) : null,
    [previewActive, activeRouteEdges, steps, previewCursor])

  // Playback uses the sampled route polyline, not the device position.
  useEffect(() => {
    if (!previewPosition || !localCamActions.current) return
    const [lon, lat] = previewPosition.coordinates
    if (previewPlaying) localCamActions.current.followCamera({ lon, lat, zoom: 14, bearing: 0, pitch: 0 })
    else localCamActions.current.flyTo(lon, lat, 14)
  }, [previewPosition, previewPlaying, cameraReady])

  // Live navigation moving-map camera modes (respects pan-to-free)
  useEffect(() => {
    if (previewActive || !followLocation || cameraMode === 'free' || !localCamActions.current) return
    if (cameraMode === 'overview') {
      localCamActions.current.fitRouteBounds()
      return
    }
    if (!gpsState.latestFix || gpsState.latestFix.quality === 'stale' || gpsState.permission === 'denied') return
    localCamActions.current.followCamera({
      lon: gpsState.latestFix.lon,
      lat: gpsState.latestFix.lat,
      zoom: cameraMode === 'heading_up' ? 14.2 : 13.2,
      bearing: cameraMode === 'heading_up' ? smoothedHeadingDeg : 0,
      pitch: cameraMode === 'heading_up' ? 38 : 0,
    })
  }, [cameraMode, followLocation, gpsState.latestFix, gpsState.permission, previewActive, smoothedHeadingDeg, cameraReady])

  const { completedRoute, remainingRoute, highlightedSegment } = useMemo(() => {
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
    if (activeRouteEdges.length === 0) {
      return { completedRoute: empty, remainingRoute: empty, highlightedSegment: empty }
    }
    const splitIdx = previewActive ? previewPosition?.edgeIndex ?? 0 : navigating ? (navProgress?.arrived ? activeRouteEdges.length : navProgress?.currentEdgeIndex ?? 0) : 0
    const fraction = previewActive ? previewPosition?.edgeFraction ?? 0 : navigating ? navProgress?.lastEdgeT ?? 0 : 0
    const split = splitJourney(activeRouteEdges,splitIdx,fraction)
    const comp = edgesToFeatureCollection(split.completed)
    const rem = edgesToFeatureCollection(split.remaining)
    const focusStep = previewActive ? steps[previewStepIndex] : (navigating ? navProgress?.activeStep : null)
    const hl = focusStep
      ? edgesToFeatureCollection(
          activeRouteEdges.slice(
            Math.max(0, focusStep.startEdgeIndex),
            Math.min(activeRouteEdges.length, Math.max(focusStep.startEdgeIndex + 1, focusStep.endEdgeIndex + 1)),
          ),
        )
      : empty
    return { completedRoute: comp, remainingRoute: rem, highlightedSegment: hl }
  }, [activeRouteEdges, navProgress?.activeStep, navProgress?.currentEdgeIndex, navProgress?.sessionState, navProgress?.lastEdgeT, navProgress?.arrived, navigating, previewActive, previewStepIndex, previewPosition, steps])

  const projectionIndex = useMemo(() => serviceLayerScope === 'ahead' ? buildRouteProjectionIndex(activeRouteEdges) : [], [activeRouteEdges,serviceLayerScope])

  const loadedLayerCounts = useMemo<Record<ServiceLayerKey, number>>(() => {
    const counts = Object.fromEntries(SERVICE_LAYER_CATALOG.map((c) => [c.key, 0])) as Record<ServiceLayerKey, number>
    for (const p of placesIndex.getAll()) {
      const cat = matchPlaceToServiceLayer(p)
      if (cat) counts[cat.key] += 1
    }
    counts.traffic_signals = offlineJunctions.filter(
      (j) => j.control_type === 'traffic_signals' || j.control_type === 'stop',
    ).length
    return counts
  }, [offlineJunctions, placesIndex])

  const { servicesGeoJson, matchingServicesTotal } = useMemo<{
    servicesGeoJson: GeoJSON.FeatureCollection
    matchingServicesTotal: number
  }>(() => {
    const enabledCats = SERVICE_LAYER_CATALOG.filter((c) => c.matchPlace && serviceLayers[c.key])
    if (enabledCats.length === 0 || placesIndex.size === 0) {
      return { servicesGeoJson: { type: 'FeatureCollection', features: [] }, matchingServicesTotal: 0 }
    }
    const routeSegments = serviceLayerScope === 'along_route' ? buildCorridorSegments(activeRouteEdges) : []
    const startEdgeIdx = navigating ? navProgress?.currentEdgeIndex ?? 0 : 0
    const destPt =
      activeRouteEdges.length > 0
        ? activeRouteEdges[activeRouteEdges.length - 1].coords.slice(-1)[0]
        : hubs[destination]
    const anchorPt: [number, number] = gpsState.latestFix
      ? [gpsState.latestFix.lon, gpsState.latestFix.lat]
      : [hubs[origin][0], hubs[origin][1]]

    const features: GeoJSON.Feature[] = []
    let matchedTotal = 0
    for (const p of placesIndex.getAll()) {
      const cat = enabledCats.find((c) => c.matchPlace?.(p))
      if (!cat) continue
      let keep = true
      if (serviceLayerScope === 'viewport') {
        keep = p.lon >= viewport[0] && p.lon <= viewport[2] && p.lat >= viewport[1] && p.lat <= viewport[3]
      } else if (serviceLayerScope === 'near_destination') {
        keep = approxDistM(p.lon, p.lat, destPt[0], destPt[1]) <= 15_000
      } else if (serviceLayerScope === 'nearby') {
        keep = approxDistM(p.lon, p.lat, anchorPt[0], anchorPt[1]) <= 20_000
      } else if (serviceLayerScope === 'ahead') {
        keep = isAheadOnRoute([p.lon, p.lat], projectionIndex, navigating && navProgress?.arrived ? activeRouteEdges.length : startEdgeIdx, navigating ? navProgress?.lastEdgeT ?? 0 : 0)
      } else if (serviceLayerScope === 'along_route') {
        keep = isNearCorridor([p.lon, p.lat], routeSegments)
      }
      if (!keep) continue
      matchedTotal += 1
      {
        features.push({
          type: 'Feature',
          properties: {
            placeId: p.placeId,
            layerKey: cat.key,
            category: p.category,
            markerColor: cat.markerColor,
            name: p.name || p.subcategory.replace(/_/g, ' '),
            subcategory: p.subcategory,
          },
          geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        })
      }
    }
    return {
      servicesGeoJson: { type: 'FeatureCollection', features },
      matchingServicesTotal: matchedTotal,
    }
  }, [activeRouteEdges, destination, gpsState.latestFix, navProgress?.currentEdgeIndex, navProgress?.lastEdgeT, navProgress?.arrived, navigating, projectionIndex, origin, placesIndex, serviceLayerScope, serviceLayers, viewport])

  const trafficSignalsGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!serviceLayers.traffic_signals || offlineJunctions.length === 0) {
      return { type: 'FeatureCollection', features: [] }
    }
    const routeSegments = serviceLayerScope === 'along_route' ? buildCorridorSegments(activeRouteEdges) : []
    const dest = activeRouteEdges.at(-1)?.coords.at(-1) ?? hubs[destination]
    const anchor = gpsState.latestFix ? [gpsState.latestFix.lon,gpsState.latestFix.lat] : hubs[origin]
    const inScope = (j: {lon:number;lat:number}) => serviceLayerScope === 'viewport' ? j.lon >= viewport[0] && j.lon <= viewport[2] && j.lat >= viewport[1] && j.lat <= viewport[3] : serviceLayerScope === 'near_destination' ? approxDistM(j.lon,j.lat,dest[0],dest[1]) <= 15000 : serviceLayerScope === 'nearby' ? approxDistM(j.lon,j.lat,anchor[0],anchor[1]) <= 20000 : serviceLayerScope === 'ahead' ? isAheadOnRoute([j.lon,j.lat],projectionIndex,navigating && navProgress?.arrived ? activeRouteEdges.length : navigating ? navProgress?.currentEdgeIndex ?? 0 : 0,navigating ? navProgress?.lastEdgeT ?? 0 : 0) : isNearCorridor([j.lon,j.lat],routeSegments)
    return {
      type: 'FeatureCollection',
      features: offlineJunctions
        .filter((j) => (j.control_type === 'traffic_signals' || j.control_type === 'stop') && inScope(j))
        .map((j) => ({
          type: 'Feature',
          properties: { id: j.id, control_type: j.control_type, name: j.name || j.control_type },
          geometry: { type: 'Point', coordinates: [j.lon, j.lat] },
        })),
    }
  }, [offlineJunctions, serviceLayers.traffic_signals, serviceLayerScope, activeRouteEdges, navProgress?.currentEdgeIndex, navProgress?.lastEdgeT, navProgress?.arrived, navigating, projectionIndex, destination, origin, gpsState.latestFix, viewport])

  const fastestGeo = useMemo<Features>(() => {
    if (selectedRouteKey === 'fastest' && activeRouteEdges.length) return edgesToFeatureCollection(activeRouteEdges)
    if (offlineRoute?.fastest.edges.length) return edgesToFeatureCollection(offlineRoute.fastest.edges)
    if (route?.fastest.geojson?.features.length) return route.fastest.geojson
    return { type: 'FeatureCollection', features: [] }
  }, [offlineRoute, route, navigating, selectedRouteKey, activeRouteEdges])

  const detourGeo = useMemo<Features>(() => {
    if (selectedRouteKey === 'detour' && activeRouteEdges.length) return edgesToFeatureCollection(activeRouteEdges)
    if (offlineRoute?.detour.edges.length) return edgesToFeatureCollection(offlineRoute.detour.edges)
    if (route?.detour.geojson?.features.length) return route.detour.geojson
    return { type: 'FeatureCollection', features: [] }
  }, [offlineRoute, route, navigating, selectedRouteKey, activeRouteEdges])

  const enabledServiceLayerCount = useMemo(
    () => SERVICE_LAYER_CATALOG.filter((c) => serviceLayers[c.key]).length,
    [serviceLayers],
  )
  const enabledPlaceLayerKeys = useMemo(
    () => SERVICE_LAYER_CATALOG.filter((c) => c.matchPlace && serviceLayers[c.key]),
    [serviceLayers],
  )
  const serviceDisplayNotice = useMemo(() => {
    if (enabledServiceLayerCount === 0) return null
    if (serviceLayers.traffic_signals && junctionStatus !== 'ready') return junctionStatus === 'corrupt' ? 'Traffic-control data damaged. Reconnect to repair.' : 'Traffic-control data not installed.'
    if (enabledPlaceLayerKeys.length > 0 && placesStatus === 'loading') return 'Preparing service data…'
    if (enabledPlaceLayerKeys.length > 0 && placesStatus === 'corrupt') return 'Service data damaged. Open offline setup to repair.'
    if ((serviceLayerScope === 'along_route' || serviceLayerScope === 'ahead') && activeRouteEdges.length === 0) return 'Plan a route or choose Viewport to see services.'
    if (enabledPlaceLayerKeys.length > 0 && (placesStatus === 'missing' || placesIndex.size === 0)) {
      return 'Service data not installed.'
    }
    if (matchingServicesTotal === 0 && !(serviceLayers.traffic_signals && trafficSignalsGeoJson.features.length > 0)) {
      return 'No mapped locations in this area.'
    }
    return null
  }, [enabledPlaceLayerKeys.length, enabledServiceLayerCount, matchingServicesTotal, placesIndex.size, placesStatus, serviceLayerScope, activeRouteEdges.length, serviceLayers.traffic_signals, trafficSignalsGeoJson.features.length, junctionStatus])

  const selectedFacilityDistNote = useMemo(() => {
    if (!selectedMapFacility) return null
    const anchor: readonly [number, number] = gpsState.latestFix
      ? [gpsState.latestFix.lon, gpsState.latestFix.lat]
      : hubs[origin]
    const straightKm = (approxDistM(anchor[0], anchor[1], selectedMapFacility.lon, selectedMapFacility.lat) / 1000).toFixed(1)
    if (activeRouteEdges.length > 0) {
      const minRouteM = distanceFromRouteM([selectedMapFacility.lon,selectedMapFacility.lat],activeRouteEdges)
      if (Number.isFinite(minRouteM)) {
        return `${(minRouteM / 1000).toFixed(1)} km geographic offset from route · ${straightKm} km straight-line`
      }
    }
    return `${straightKm} km straight-line (route required for road detour)`
  }, [activeRouteEdges, gpsState.latestFix, origin, selectedMapFacility])
  const avoidedGeo = route?.avoided ?? { type: 'FeatureCollection', features: [] }
  const roadsGeo = visibleRoads?.roads ?? { type: 'FeatureCollection', features: [] }

  const handleMyLocation = () => {
    setFollowLocation(true)
    if (navigating) setCameraMode('heading_up')
    if (!gpsState.watching) {
      gpsController.start()
    } else if (gpsState.latestFix && localCamActions.current) {
      localCamActions.current.flyTo(gpsState.latestFix.lon, gpsState.latestFix.lat, 13.5)
    }
  }

  const activeRouteSummary = offlineRoute
    ? `${(offlineRoute[selectedRouteKey].distanceM / 1000).toFixed(1)} km (offline)`
    : route
      ? `${(route[selectedRouteKey].distance_m / 1000).toFixed(1)} km, ${Math.round(route[selectedRouteKey].eta_sec / 60)} min`
      : 'Plan corridor route'

  return (
    <div className="relative h-full w-full overflow-hidden bg-[var(--background)]">
      {/* Edge-to-Edge Full-Viewport Cartographic Map */}
      <section className="relative h-full w-full" aria-label="North Eastern Region operations map">
        <MapBoundary
          fallback={
            <div className="flex h-full items-center justify-center p-6 text-[14px] text-[var(--text-secondary)]">
              The interactive map could not initialize in this browser context.
            </div>
          }
        >
          <OperationsMap
            roads={roadsGeo}
            fastest={fastestGeo}
            detour={detourGeo}
            avoided={avoidedGeo}
            incidents={incidents}
            historicalLandslides={historical}
            districtBoundaries={districtBoundaries}
            completedRoute={completedRoute}
            remainingRoute={activeRouteEdges.length > 0 ? remainingRoute : undefined}
            highlightedSegment={highlightedSegment}
            servicesGeoJson={servicesGeoJson}
            trafficSignalsGeoJson={trafficSignalsGeoJson}
            showLayers={layers}
            terrain={terrain}
            riskAlert={status?.risk_alert ?? 0.7}
            selectedRouteKey={selectedRouteKey}
            userFix={gpsState.latestFix}
            headingArrowDeg={smoothedHeadingDeg}
            recordedTrack={gpsTrack}
            autoFitRoute={!navigating && !followLocation && !previewActive}
            cameraStateRef={cameraStateRef}
            onCameraReady={onCameraReady}
            onTerrainActive={setTerrainActive}
            onViewport={setViewport}
            onUserPanStart={() => {
              setFollowLocation(false)
              setCameraMode('free')
            }}
            onSelectServiceId={(pid) => {
              const p = placesIndex.getById(pid)
              if (p) setSelectedMapFacility(p)
            }}
            onMapSelectPoint={(lon, lat) => {
              const nearest = nearestHubForPosition({ lon, lat })
              setMapPin({ lon, lat, nearest })
            }}
          >
            {previewPosition && (
              <Marker longitude={previewPosition.coordinates[0]} latitude={previewPosition.coordinates[1]} anchor="center">
                <div role="img" aria-label="Simulated route preview position" title="Planned route preview — not GPS" className="rounded-full border-2 border-white bg-amber-700 p-2 text-white shadow-md">
                  <Navigation size={17} aria-hidden="true" />
                </div>
              </Marker>
            )}
            {hubNames.map((name) => (
              <Marker key={name} longitude={hubs[name][0]} latitude={hubs[name][1]} anchor="left">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setDestination(name)
                    setDesktopSheetOpen(true)
                  }}
                  className={cn('hub-tag', (name === origin || name === destination) && 'hub-selected')}
                  title={`Select ${name} as destination`}
                >
                  <i />
                  {name}
                </button>
              </Marker>
            ))}

            {mapPin && (
              <Marker longitude={mapPin.lon} latitude={mapPin.lat} anchor="bottom">
                <MapPin size={22} className="text-[var(--location-selected)]" />
              </Marker>
            )}

            {focusedPlace && (
              <Marker longitude={focusedPlace.lon} latitude={focusedPlace.lat} anchor="bottom" style={{ zIndex: 12 }}>
                <div className="flex flex-col items-center">
                  <span className="mb-0.5 rounded bg-[var(--nav-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--nav-text)] shadow whitespace-nowrap border border-[var(--border)]">
                    {focusedPlace.name}
                  </span>
                  <MapPin size={24} className="text-[var(--primary)]" />
                </div>
              </Marker>
            )}

            {assistantHighlights.slice(0, 12).map((hp) => (
              <Marker key={`ai-hl-${hp.placeId}`} longitude={hp.lon} latitude={hp.lat} anchor="bottom" style={{ zIndex: 11 }}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setSelectedMapFacility(hp)
                  }}
                  title={`${hp.name || hp.subcategory} (${hp.subcategory})`}
                  className="flex flex-col items-center cursor-pointer"
                >
                  <span className="mb-0.5 rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--primary)] shadow whitespace-nowrap border border-[var(--primary)]">
                    {hp.name || hp.subcategory.replace(/_/g, ' ')}
                  </span>
                  <MapPin size={20} className="text-[var(--status-warning)]" />
                </button>
              </Marker>
            ))}

            {fleet.frame?.vehicles.map((vehicle) => (
              <Marker key={vehicle.id} longitude={vehicle.position.lon} latitude={vehicle.position.lat} style={{ zIndex: 5 }}>
                <button
                  type="button"
                  title={`${vehicle.code}, ${vehicle.cargo}, ${vehicle.status} (SIMULATED)`}
                  aria-label={`${vehicle.code} ${vehicle.cargo} ${vehicle.status}`}
                  className={cn('truck-pin', vehicle.status === 'waiting' && 'truck-waiting')}
                >
                  <Truck size={12} />
                </button>
              </Marker>
            ))}
          </OperationsMap>
        </MapBoundary>

        {/* Desktop Floating Route / Place Sheet (Concept A — sits below floating #global-place-search) */}
        <div className="hidden md:flex pointer-events-none absolute left-3 top-[64px] bottom-14 z-10 w-[356px] max-w-[calc(100vw-24px)] flex-col gap-2">
          <div className="pointer-events-auto flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 shadow-[var(--shadow-sm)]">
            <div className="min-w-0 truncate text-[12px]">
              <span className="font-semibold text-[var(--text-primary)]">{origin} to {destination}</span>
              <span className="ml-2 text-[var(--text-secondary)] tabular-nums">{activeRouteSummary}</span>
            </div>
            <button
              type="button"
              onClick={() => setDesktopSheetOpen((o) => !o)}
              aria-label={desktopSheetOpen ? 'Hide panel' : 'Directions'}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              {desktopSheetOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
              <span>{desktopSheetOpen ? 'Hide' : 'Directions'}</span>
            </button>
          </div>

          {desktopSheetOpen && (
            <aside
              aria-label="Route planning panel"
              className="pointer-events-auto flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-md)]"
            >
              {mapPin && (
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2 text-[12px]">
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--text-primary)]">
                      Selected point near {mapPin.nearest}
                    </div>
                    <div className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                      {mapPin.lat.toFixed(4)}, {mapPin.lon.toFixed(4)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setOrigin(mapPin.nearest)
                        setMapPin(null)
                      }}
                      className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--surface-hover)]"
                    >
                      From
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDestination(mapPin.nearest)
                        setMapPin(null)
                      }}
                      className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--surface-hover)]"
                    >
                      To
                    </button>
                    <button
                      type="button"
                      aria-label="Clear selected point"
                      onClick={() => setMapPin(null)}
                      className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              )}
              <RouteSheet />
            </aside>
          )}
        </div>

        {/* Mobile Quick Filter Chips (Concept C — under floating search capsule) */}
        <div className="md:hidden pointer-events-none absolute inset-x-3 top-14 z-10 flex items-center gap-1.5 overflow-x-auto pb-1">
          {([
            ['risk_weighted', 'Risk-informed'],
            ['fastest', 'Fastest'],
            ['shortest', 'Shortest'],
          ] as const).map(([modeId, label]) => (
            <button
              key={modeId}
              type="button"
              onClick={() => setRoutingMode(modeId)}
              className={cn(
                'pointer-events-auto shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-medium shadow-[var(--shadow-sm)]',
                routingMode === modeId
                  ? 'border-[var(--primary-btn-bg)] bg-[var(--primary-btn-bg)] text-[var(--primary-text)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]',
              )}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setLayers((prev) => ({ ...prev, historical: !prev.historical }))}
            className={cn(
              'pointer-events-auto shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-medium shadow-[var(--shadow-sm)]',
              layers.historical
                ? 'border-[var(--status-warning)] bg-[var(--status-warning-bg)] text-[var(--status-warning)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]',
            )}
          >
            Landslides
          </button>
        </div>

        {/* Visible Quick Nearby Services Bar + Honest Count / Missing Status */}
        <div
          data-testid="nearby-services-bar"
          className="pointer-events-none absolute left-[376px] right-[464px] top-3 z-10 hidden xl:flex flex-col items-start gap-1.5"
        >
          <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-translucent)] px-2 py-1.5 shadow-[var(--shadow-sm)]">
            {QUICK_SERVICE_GROUPS.map((grp) => {
              const allActive = grp.keys.every((k) => serviceLayers[k])
              const totalLoaded = grp.keys.reduce((sum, k) => sum + (loadedLayerCounts[k] ?? 0), 0)
              return (
                <button
                  key={grp.id}
                  type="button"
                  data-testid={`nearby-chip-${grp.id}`}
                  aria-pressed={allActive}
                  onClick={() => {
                    for (const k of grp.keys) {
                      if (allActive || !serviceLayers[k]) toggleServiceLayer(k)
                    }
                  }}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                    allActive
                      ? 'border-[var(--primary-btn-bg)] bg-[var(--primary-btn-bg)] text-[var(--primary-text)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]',
                  )}
                >
                  <span>{grp.label}</span>
                  {placesIndex.size > 0 && (
                    <span className="opacity-80 tabular-nums text-[10px]">({totalLoaded})</span>
                  )}
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => setLayersOpen((v) => !v)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              More (18)
            </button>
            <select
              aria-label="Service overlay scope"
              value={serviceLayerScope}
              onChange={(e) => setServiceLayerScope(e.target.value as ServiceLayerScope)}
              className="h-6 rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 text-[11px] text-[var(--text-primary)]"
            >
              <option value="along_route">Along route</option>
              <option value="ahead">Ahead</option>
              <option value="near_destination">Near destination</option>
              <option value="nearby">Nearby</option>
              <option value="viewport">Viewport</option>
            </select>
            {enabledServiceLayerCount > 0 && (
              <span className="px-1.5 text-[10.5px] text-[var(--text-secondary)] tabular-nums">
                Showing {servicesGeoJson.features.length}
                {matchingServicesTotal > servicesGeoJson.features.length ? ` / ${matchingServicesTotal}` : ''}
              </span>
            )}
          </div>
          {serviceDisplayNotice && (
            <div
              data-testid="service-empty-notice"
              className="pointer-events-auto flex items-center gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-2.5 py-1 text-[11px] text-[var(--status-warning)] shadow-[var(--shadow-sm)]"
            >
              <span>{serviceDisplayNotice}</span>
              {serviceDisplayNotice === 'Service data not installed.' && onOpenOfflineSetup && (
                <button
                  type="button"
                  onClick={onOpenOfflineSetup}
                  className="font-semibold underline"
                >
                  Install offline setup
                </button>
              )}
            </div>
          )}
        </div>

        {/* Edge Map Controls & Travel Assistant Drawer (Top-Right on Desktop, Mid-Right on Mobile) */}
        <div className="absolute right-3 top-24 md:top-3 z-20 flex flex-col items-end gap-2">
          <div className="flex flex-col md:flex-row items-end md:items-center gap-1.5">
            {onOpenEmergency && (
              <Button
                variant="outline"
                onClick={onOpenEmergency}
                aria-label="Open emergency 112 assistance"
                className="md:hidden h-9 min-h-9 border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2.5 text-[12px] text-[var(--status-danger)] shadow-[var(--shadow-sm)]"
              >
                <PhoneCall size={14} />
              </Button>
            )}
            <Button
              variant={followLocation ? 'primary' : 'outline'}
              onClick={handleMyLocation}
              aria-label="My location"
              className="h-9 min-h-9 px-2.5 text-[12px] shadow-[var(--shadow-sm)]"
            >
              <LocateFixed size={15} />
              <span className="hidden md:inline">My location</span>
            </Button>

            <Button
              variant={layersOpen ? 'secondary' : 'outline'}
              onClick={() => setLayersOpen((v) => !v)}
              aria-expanded={layersOpen}
              aria-label="Layers"
              className="h-9 min-h-9 px-2.5 text-[12px] shadow-[var(--shadow-sm)]"
            >
              <Layers size={15} />
              <span className="hidden md:inline">Layers</span>
            </Button>

            <Button
              variant="outline"
              onClick={() => {
                setCameraMode(
                  cameraMode === 'heading_up' ? 'north_up' : cameraMode === 'north_up' ? 'overview' : 'heading_up',
                )
                setFollowLocation(true)
              }}
              aria-label={
                cameraMode === 'heading_up'
                  ? 'Heading up camera mode'
                  : cameraMode === 'north_up'
                    ? 'North up camera mode'
                    : cameraMode === 'overview'
                      ? 'Overview camera mode'
                      : 'Free pan camera mode'
              }
              className="h-9 min-h-9 px-2 text-[11px] shadow-[var(--shadow-sm)]"
              title="Switch map camera mode"
            >
              <Compass size={14} />
              <span className="hidden md:inline">
                {cameraMode === 'heading_up' ? 'Heading up' : cameraMode === 'north_up' ? 'North up' : cameraMode === 'overview' ? 'Overview' : 'Free pan'}
              </span>
            </Button>

            {(cameraMode === 'free' || (navigating && !followLocation)) && (
              <Button
                variant="primary"
                onClick={recenterNavigationCamera}
                className="h-9 min-h-9 px-2.5 text-[12px] shadow-[var(--shadow-md)]"
              >
                <LocateFixed size={14} /> Recenter
              </Button>
            )}

            <Button
              variant="outline"
              onClick={() => {
                setFollowLocation(false)
                setCameraMode('overview')
                localCamActions.current?.fitRouteBounds()
              }}
              aria-label="Route overview"
              className="h-9 min-h-9 px-2 text-[11px] shadow-[var(--shadow-sm)]"
              title="Fit active corridor route on map"
            >
              <Route size={14} />
              <span className="hidden md:inline">Route overview</span>
            </Button>

            <Button
              variant="outline"
              onClick={() => {
                setFollowLocation(false)
                setCameraMode('free')
                localCamActions.current?.recenterNer()
              }}
              aria-label="Recenter on Northeast India"
              className="h-9 min-h-9 w-9 px-0 shadow-[var(--shadow-sm)]"
              title="Recenter corridor"
            >
              <Maximize2 size={15} />
            </Button>
          </div>

          <AssistantPanel
            open={Boolean(assistantOpen)}
            onClose={() => onCloseAssistant?.()}
            onOpenSetup={() => onOpenOfflineSetup?.()}
          />

          {layersOpen && (
            <div
              role="region"
              aria-label="Map layers"
              className="w-72 max-h-[70vh] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-md)] space-y-2.5 text-[12px]"
            >
              <div className="flex items-center justify-between font-semibold text-[var(--text-primary)] pb-1.5 border-b border-[var(--border)]">
                <span>Map layers &amp; nearby services</span>
                <button
                  type="button"
                  aria-label="Close layers"
                  onClick={() => setLayersOpen(false)}
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="space-y-1.5">
                {([
                  ['risk', 'Road hazard risk'],
                  ['flood', 'Discharge flood index'],
                  ['incidents', 'Field reports'],
                  ['historical', 'Historical landslides'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center justify-between gap-2 cursor-pointer">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={layers[key]}
                      onChange={() => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
                    />
                  </label>
                ))}
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="inline-flex items-center gap-1">
                    <Mountain size={13} /> 3D terrain
                  </span>
                  <input
                    type="checkbox"
                    checked={terrain}
                    onChange={() => setTerrain((c) => !c)}
                  />
                </label>
                {terrain && !terrainActive && (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    3D terrain requires remote hillshade tiles (disabled in offline/strict CSP mode).
                  </p>
                )}
              </div>

              <div className="border-t border-[var(--border)] pt-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">Nearby services (18)</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        hideAllServiceLayers()
                        setAssistantHighlights([])
                      }}
                      className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--surface-subtle)]"
                    >
                      Hide all
                    </button>
                    {canRestoreServiceLayers && (
                      <button
                        type="button"
                        onClick={restorePreviousServiceLayers}
                        className="rounded border border-[var(--primary)] px-1.5 py-0.5 text-[10px] text-[var(--primary)] hover:bg-[var(--surface-subtle)]"
                      >
                        Restore
                      </button>
                    )}
                  </div>
                </div>
                {serviceDisplayNotice && (
                  <div className="rounded border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-2 py-1 text-[11px] text-[var(--status-warning)]">
                    {serviceDisplayNotice}
                  </div>
                )}
                <label className="block text-[11px] text-[var(--text-secondary)]">
                  Display scope ({matchingServicesTotal} matched)
                  <select
                    value={serviceLayerScope}
                    onChange={(e) => setServiceLayerScope(e.target.value as ServiceLayerScope)}
                    className="mt-1 h-7 w-full rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 text-[11px] text-[var(--text-primary)]"
                  >
                    <option value="along_route">Along route corridor</option>
                    <option value="ahead">Ahead on active route</option>
                    <option value="near_destination">Near destination</option>
                    <option value="nearby">Near current position</option>
                    <option value="viewport">Current map viewport</option>
                  </select>
                </label>
                <div className="space-y-1">
                  {SERVICE_LAYER_CATALOG.map((item) => (
                    <label key={item.key} className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          className="inline-block h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: item.markerColor }}
                        />
                        <span className="truncate">{item.label}</span>
                        <span className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                          ({loadedLayerCounts[item.key].toLocaleString()})
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={serviceLayers[item.key]}
                        onChange={() => toggleServiceLayer(item.key)}
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {selectedMapFacility && (
            <div
              role="dialog"
              aria-label="Selected facility details"
              className="w-72 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-md)] space-y-2 text-[12px]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-[var(--text-primary)] truncate">
                    {selectedMapFacility.name || `Unnamed ${selectedMapFacility.subcategory.replace(/_/g, ' ')}`}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {selectedMapFacility.category} / {selectedMapFacility.subcategory} · {selectedMapFacility.district || selectedMapFacility.state || 'NER'}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close facility popup"
                  onClick={() => setSelectedMapFacility(null)}
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X size={14} />
                </button>
              </div>
              {selectedMapFacility.address && (
                <div className="text-[11px] text-[var(--text-secondary)]">{selectedMapFacility.address}</div>
              )}
              <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                Coords: {selectedMapFacility.lat.toFixed(4)}, {selectedMapFacility.lon.toFixed(4)}
                {selectedMapFacility.openingHours ? ` · Hours: ${selectedMapFacility.openingHours}` : ' · Operating status: Unknown'}
              </div>
              {selectedFacilityDistNote && (
                <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                  Distance: {selectedFacilityDistNote}
                </div>
              )}
              <div className="text-[10.5px] text-[var(--text-secondary)]">
                Tel: {selectedMapFacility.phone || 'Not recorded'} · Source record: {selectedMapFacility.sourceRecordId}
              </div>
              {selectedMapFacility.subcategory === 'clinic' && (
                <div className="text-[10.5px] text-[var(--status-warning)]">
                  Clinic entry — emergency trauma capability is unverified in offline data.
                </div>
              )}
              {(selectedMapFacility.subcategory === 'telephone' || selectedMapFacility.subcategory === 'emergency_phone') && (
                <div className="text-[10.5px] text-[var(--status-warning)]">
                  Sparse public telephone record from OpenStreetMap; availability may vary on site.
                </div>
              )}
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Button
                  variant="primary"
                  className="min-h-7 px-2 text-[11px]"
                  onClick={() =>
                    void routeToCoordinates(
                      { lon: selectedMapFacility.lon, lat: selectedMapFacility.lat },
                      selectedMapFacility.name || selectedMapFacility.subcategory,
                    )
                  }
                >
                  <Navigation size={12} /> Navigate
                </Button>
                <Button
                  variant="outline"
                  className="min-h-7 px-2 text-[11px]"
                  onClick={() =>
                    void addStopToCoordinates(
                      { lon: selectedMapFacility.lon, lat: selectedMapFacility.lat },
                      selectedMapFacility.name || selectedMapFacility.subcategory,
                    )
                  }
                >
                  <Plus size={12} /> Add stop
                </Button>
                <Button
                  variant="outline"
                  className="min-h-7 px-2 text-[11px]"
                  onClick={() => {
                    const text = `${selectedMapFacility.name || selectedMapFacility.subcategory} (${selectedMapFacility.lat.toFixed(5)}, ${selectedMapFacility.lon.toFixed(5)})`
                    void navigator.clipboard?.writeText(text).catch(() => {})
                    setCopiedFacilityId(selectedMapFacility.placeId)
                    setTimeout(() => setCopiedFacilityId(null), 2000)
                  }}
                >
                  <Copy size={11} /> {copiedFacilityId === selectedMapFacility.placeId ? 'Copied' : 'Copy location'}
                </Button>
                {selectedMapFacility.phone && (
                  <a
                    href={`tel:${selectedMapFacility.phone}`}
                    className="inline-flex min-h-7 items-center gap-1 rounded border border-[var(--border)] px-2 text-[11px] hover:bg-[var(--surface-subtle)]"
                  >
                    <PhoneCall size={11} /> Call
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {navigating && navigationPaused && (
          <div className="pointer-events-none absolute left-1/2 top-24 md:top-3 z-20 -translate-x-1/2 rounded-full border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 py-1 text-[12px] font-medium text-[var(--status-warning)] shadow-[var(--shadow-sm)]">
            Navigation paused (automatic maneuver progress suspended)
          </div>
        )}

        {/* Road Cap / Fetch Status Notice (positioned cleanly above bottom legend so it never covers top service bar) */}
        {(visibleRoads?.truncated || roadError) && (
          <div
            role="status"
            className="pointer-events-none absolute left-3 md:left-[380px] bottom-14 md:bottom-12 z-10 rounded-md border border-[var(--status-warning-border)] bg-[var(--surface-translucent)] px-2.5 py-1 text-[11px] text-[var(--status-warning)] shadow-[var(--shadow-sm)]"
          >
            {roadError || 'Road display capped at 14,000 segments; zoom in for finer detail.'}
          </div>
        )}

        {/* Restrained Bottom-Left Cartographic Legend + Explicit SIMULATED Tag */}
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden lg:flex flex-wrap items-center gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-translucent)] px-3 py-1.5 text-[12px] text-[var(--text-secondary)] shadow-[var(--shadow-sm)]">
          <span className="font-medium text-[var(--text-primary)]">Northeast India (8 states)</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--status-safe)]" /> Lower risk
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--status-warning)]" /> Caution
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--status-danger)]" /> Blocked
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-3 rounded-sm bg-[var(--route-primary)]" /> Selected route
          </span>
          <StatusTag tone="neutral" className="text-[11px] py-0">
            SIMULATED
          </StatusTag>
        </div>

        {/* Mobile Reopen Chip When Sheet Is Dismissed */}
        {mobileSheetState === 'dismissed' && (
          <div className="md:hidden absolute bottom-3 left-3 right-14 z-20 flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 shadow-[var(--shadow-md)]">
            <button
              type="button"
              onClick={() => setMobileSheetState('collapsed')}
              className="min-w-0 flex-1 text-left text-[13px] font-medium truncate"
            >
              {origin} to {destination} ({activeRouteSummary})
            </button>
            <Button variant="primary" className="min-h-8 px-2.5 text-[12px]" onClick={startNavigation}>
              <Navigation size={13} /> Go
            </Button>
          </div>
        )}

        {/* Mobile 3-State Expandable Bottom Sheet (Concept C) */}
        {mobileSheetState !== 'dismissed' && (
          <div
            className={cn(
              'md:hidden absolute inset-x-0 bottom-0 z-20 rounded-t-xl border-t border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-md)] flex flex-col',
              mobileSheetState === 'expanded'
                ? 'h-[76dvh]'
                : mobileSheetState === 'half'
                  ? 'h-[48dvh]'
                  : 'h-auto',
            )}
          >
            {/* Sheet Grab Handle & Header */}
            <div className="flex flex-col border-b border-[var(--border)] px-4 pt-2 pb-2.5">
              <div className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-[var(--border-strong)]" aria-hidden="true" />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setMobileSheetState((s) =>
                      s === 'collapsed' ? 'half' : s === 'half' ? 'expanded' : 'collapsed',
                    )
                  }
                  aria-expanded={mobileSheetState !== 'collapsed'}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="text-[14px] font-semibold truncate">
                    {origin} to {destination}
                  </div>
                  <div className="text-[12px] text-[var(--text-secondary)] tabular-nums truncate">
                    {route
                      ? `${(route[selectedRouteKey].distance_m / 1000).toFixed(1)} km, ${Math.round(route[selectedRouteKey].eta_sec / 60)} min`
                      : offlineRoute
                        ? `${(offlineRoute[selectedRouteKey].distanceM / 1000).toFixed(1)} km (offline)`
                        : 'Tap to plan route and options'}
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  {mobileSheetState === 'collapsed' && (route || offlineRoute) && (
                    <Button variant="primary" className="min-h-8 px-2.5 text-[12px]" onClick={startNavigation}>
                      Start
                    </Button>
                  )}
                  <button
                    type="button"
                    aria-label={mobileSheetState === 'collapsed' ? 'Expand route sheet' : 'Collapse route sheet'}
                    onClick={() =>
                      setMobileSheetState((s) => (s === 'collapsed' ? 'half' : 'collapsed'))
                    }
                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border)] text-[var(--text-secondary)]"
                  >
                    {mobileSheetState === 'collapsed' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss route sheet"
                    onClick={() => setMobileSheetState('dismissed')}
                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border)] text-[var(--text-secondary)]"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
            </div>

            {mobileSheetState !== 'collapsed' && (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <RouteSheet compact />
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
