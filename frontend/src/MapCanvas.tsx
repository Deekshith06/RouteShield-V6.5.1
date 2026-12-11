import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Map, { Layer, MapProvider, Marker, NavigationControl, Source, useMap, type MapLayerMouseEvent, type ViewStateChangeEvent } from 'react-map-gl/maplibre'
import { setWorkerUrl, type ExpressionSpecification, type StyleSpecification, type GeoJSONSource } from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { bounds, empty, type Features, type TileManifest } from './api'
import type { ValidatedFix } from './gpsDiagnostics'
import { useTheme, type ResolvedTheme } from './theme/ThemeProvider'

if (typeof window !== 'undefined' && typeof setWorkerUrl === 'function') {
  setWorkerUrl(maplibreWorkerUrl)
}

export interface CameraSnapshot {
  longitude: number
  latitude: number
  zoom: number
  bearing: number
  pitch: number
}

export const DEFAULT_CAMERA: CameraSnapshot = {
  longitude: 92.56,
  latitude: 25.05,
  zoom: 6.55,
  bearing: 0,
  pitch: 0,
}

/**
 * Coordinated Light & Dark cartographic road-atlas styles using the real vector `roads` layer.
 * Renders cased trunk National Highways over primary and secondary corridors for regional and local legibility.
 */
export function corridorStyle(
  extent: TileManifest['bounds'],
  theme: ResolvedTheme = 'light',
): StyleSpecification {
  const isDark = theme === 'dark'
  return {
    version: 8,
    sources: {
      corridors: {
        type: 'vector',
        tiles: [`${location.origin}/api/v1/tiles/{z}/{x}/{y}.pbf`],
        minzoom: 5,
        maxzoom: 10,
        bounds: extent,
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': isDark ? '#0D1015' : '#E7EDF3' },
      },
      {
        id: 'corridors',
        type: 'line',
        source: 'corridors',
        'source-layer': 'roads',
        filter: ['!', ['in', ['get', 'highway'], ['literal', ['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link']]]],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': isDark ? '#2A3340' : '#CBD5E1',
          'line-opacity': isDark ? 0.72 : 0.85,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.45, 8, 0.9, 11, 1.5, 14, 2.5],
        },
      },
      {
        id: 'corridors-primary-casing',
        type: 'line',
        source: 'corridors',
        'source-layer': 'roads',
        filter: ['in', ['get', 'highway'], ['literal', ['primary', 'primary_link']]],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': isDark ? '#0B0E14' : '#94A3B8',
          'line-opacity': 0.8,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1.4, 8, 2.2, 11, 3.4, 14, 5.0],
        },
      },
      {
        id: 'corridors-primary',
        type: 'line',
        source: 'corridors',
        'source-layer': 'roads',
        filter: ['in', ['get', 'highway'], ['literal', ['primary', 'primary_link']]],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': isDark ? '#4B5B70' : '#FFFFFF',
          'line-opacity': 0.95,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.8, 8, 1.4, 11, 2.2, 14, 3.6],
        },
      },
      {
        id: 'corridors-trunk-casing',
        type: 'line',
        source: 'corridors',
        'source-layer': 'roads',
        filter: ['in', ['get', 'highway'], ['literal', ['motorway', 'motorway_link', 'trunk', 'trunk_link']]],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': isDark ? '#080B10' : '#64748B',
          'line-opacity': 0.9,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 2.0, 8, 3.0, 11, 4.4, 14, 6.4],
        },
      },
      {
        id: 'corridors-trunk',
        type: 'line',
        source: 'corridors',
        'source-layer': 'roads',
        filter: ['in', ['get', 'highway'], ['literal', ['motorway', 'motorway_link', 'trunk', 'trunk_link']]],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': isDark ? '#70849E' : '#F8FAFC',
          'line-opacity': 0.98,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1.1, 8, 1.9, 11, 2.9, 14, 4.6],
        },
      },
    ],
  }
}

const cartoDark = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json'
const cartoLight = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'
const allowRemoteBasemap = import.meta.env.VITE_ENABLE_REMOTE_BASEMAP === 'true'
const emptyGeoJson: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

const riskColor = (threshold: number, theme: ResolvedTheme): ExpressionSpecification => [
  'case',
  ['==', ['get', 'blocked'], true],
  theme === 'dark' ? '#F87171' : '#B91C1C',
  ['==', ['get', 'risk'], null],
  theme === 'dark' ? '#475569' : '#94A3B8',
  ['>=', ['coalesce', ['get', 'risk'], 0], threshold],
  theme === 'dark' ? '#FBBF24' : '#D97706',
  theme === 'dark' ? '#2A7A62' : '#4C8B74',
]

function buildAccuracyCircleFeature(fix: ValidatedFix | null): GeoJSON.FeatureCollection {
  if (!fix) return emptyGeoJson
  const steps = 48
  const latRad = (fix.lat * Math.PI) / 180
  const mPerDegLat = 111_132.92
  const mPerDegLon = Math.max(10_000, 111_412.84 * Math.cos(latRad))
  const rM = Math.min(2500, Math.max(8, fix.accuracyM))
  const coords: [number, number][] = []
  for (let i = 0; i <= steps; i += 1) {
    const a = (i / steps) * 2 * Math.PI
    coords.push([fix.lon + (rM * Math.cos(a)) / mPerDegLon, fix.lat + (rM * Math.sin(a)) / mPerDegLat])
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { accuracyM: fix.accuracyM },
        geometry: { type: 'Polygon', coordinates: [coords] },
      },
    ],
  }
}

function buildTrackGeoJson(track: readonly ValidatedFix[]): GeoJSON.FeatureCollection {
  if (track.length < 2) return emptyGeoJson
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: track.map((pt) => [pt.lon, pt.lat]),
        },
      },
    ],
  }
}

export interface MapCameraActions {
  zoomIn: () => void
  zoomOut: () => void
  resetNorth: () => void
  recenterNer: () => void
  flyTo: (lon: number, lat: number, zoom?: number) => void
  followCamera: (opts: { lon: number; lat: number; zoom: number; bearing: number; pitch: number }) => void
  fitRouteBounds: () => void
}

function collectBounds(...collections: Array<Features | GeoJSON.FeatureCollection | undefined>): [[number, number], [number, number]] | null {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const collection of collections) {
    if (!collection) continue
    for (const feature of collection.features) {
      if (feature.geometry.type !== 'LineString') continue
      for (const [lon, lat] of feature.geometry.coordinates) {
        west = Math.min(west, lon)
        east = Math.max(east, lon)
        south = Math.min(south, lat)
        north = Math.max(north, lat)
      }
    }
  }
  return Number.isFinite(west) ? [[west, south], [east, north]] : null
}

function FitRoute({
  fastest,
  detour,
  remaining,
  completed,
  enabled,
}: {
  fastest: Features | GeoJSON.FeatureCollection
  detour: Features | GeoJSON.FeatureCollection
  remaining: Features | GeoJSON.FeatureCollection
  completed: Features | GeoJSON.FeatureCollection
  enabled: boolean
}) {
  const { operations } = useMap()
  useEffect(() => {
    if (!enabled) return
    const box = collectBounds(fastest, detour, remaining, completed)
    if (operations && box) {
      const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768
      operations.fitBounds(box, {
        padding: isDesktop
          ? { top: 76, bottom: 72, left: 396, right: 72 }
          : { top: 110, bottom: 150, left: 44, right: 44 },
        maxZoom: 11,
        duration: 480,
      })
    }
  }, [operations, fastest, detour, remaining, completed, enabled])
  return null
}

/** Read-only, local browser-test observation; enabled explicitly with ?audit=1.
 * Does not mutate map, location, authentication, navigation or network state. */
const MAP_AUDIT_ENABLED = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('audit') === '1'
function MapAuditBridge({planned}: {planned: GeoJSON.FeatureCollection}) {
  const {operations}=useMap()
  useEffect(()=>{
    if (!operations || !MAP_AUDIT_ENABLED) return
    const map=operations.getMap(), container=map.getContainer()
    const observe=(event: Event)=>{
      const detail=(event as CustomEvent<{result?:unknown}>).detail
      if (!detail) return
      try {
        const ids=['primary-route-line','completed-route-line','service-points-circle','service-clusters','traffic-signals-dot']
        const layers=ids.filter(id=>map.getLayer(id))
        const rendered=layers.length ? map.queryRenderedFeatures({layers}) : []
        const counts=Object.fromEntries(ids.map(id=>[id,rendered.filter(f=>f.layer.id===id).length]))
        const servicePoints=rendered.filter(f=>f.layer.id==='service-points-circle' && f.geometry.type==='Point').map(f=>{
          const coord=(f.geometry as GeoJSON.Point).coordinates
          const point=map.project([coord[0],coord[1]])
          return {placeId:f.properties?.placeId,layerKey:f.properties?.layerKey,x:point.x,y:point.y}
        })
        const center=map.getCenter()
        const snapshot={counts,servicePoints,center:[center.lng,center.lat],planned:planned.features.filter(f=>f.geometry.type==='LineString').map(f=>(f.geometry as GeoJSON.LineString).coordinates), plannedEdgeMetrics:planned.features.filter(f=>f.geometry.type==='LineString').map(f=>({lengthM:f.properties?.length_m,travelSec:f.properties?.travel_sec}))}
        const source=map.getSource('nearby-services') as GeoJSONSource | undefined
        const clusterIds=[...new Set(rendered.filter(f=>f.layer.id==='service-clusters').map(f=>Number(f.properties?.cluster_id)).filter(Number.isFinite))].slice(0,30)
        detail.result=Promise.all(clusterIds.map(async id=>{
          try {return (await source?.getClusterLeaves(id,1,0))?.[0]?.properties?.layerKey ?? null} catch {return null}
        })).then(clusterCategories=>({...snapshot,clusterCategories}))
      } catch {detail.result=null}
    }
    container.addEventListener('routeshield:inspect-map',observe)
    return ()=>container.removeEventListener('routeshield:inspect-map',observe)
  },[operations,planned])
  return null
}

function CameraControllerBridge({
  onReady,
  cameraRef,
  fastest,
  detour,
  remaining,
  completed,
}: {
  onReady?: (actions: MapCameraActions) => void
  cameraRef: React.MutableRefObject<CameraSnapshot>
  fastest: Features | GeoJSON.FeatureCollection
  detour: Features | GeoJSON.FeatureCollection
  remaining: Features | GeoJSON.FeatureCollection
  completed: Features | GeoJSON.FeatureCollection
}) {
  const { operations } = useMap()
  const boundsRef = useRef(collectBounds(fastest, detour, remaining, completed))
  boundsRef.current = collectBounds(fastest, detour, remaining, completed)
  useEffect(() => {
    if (!operations || !onReady) return
    onReady({
      zoomIn: () => operations.zoomIn({ duration: 220 }),
      zoomOut: () => operations.zoomOut({ duration: 220 }),
      resetNorth: () => operations.easeTo({ bearing: 0, pitch: 0, duration: 260 }),
      recenterNer: () => {
        cameraRef.current = { ...DEFAULT_CAMERA }
        operations.flyTo({
          center: [DEFAULT_CAMERA.longitude, DEFAULT_CAMERA.latitude],
          zoom: DEFAULT_CAMERA.zoom,
          bearing: 0,
          pitch: 0,
          duration: 450,
        })
      },
      flyTo: (lon, lat, zoom = 12) => {
        operations.flyTo({ center: [lon, lat], zoom, duration: 450 })
      },
      followCamera: ({ lon, lat, zoom, bearing, pitch }) => {
        operations.easeTo({ center: [lon, lat], zoom, bearing, pitch, duration: 380 })
      },
      fitRouteBounds: () => {
        const box = boundsRef.current
        if (!box) return
        const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 768
        operations.fitBounds(box, {
          padding: isDesktop
            ? { top: 76, bottom: 72, left: 396, right: 72 }
            : { top: 110, bottom: 150, left: 44, right: 44 },
          maxZoom: 12,
          duration: 450,
        })
      },
    })
  }, [operations, onReady, cameraRef])
  return null
}

function isMapStyle(value: unknown): value is StyleSpecification {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    value.version === 8 &&
    'sources' in value &&
    typeof value.sources === 'object' &&
    value.sources !== null &&
    'layers' in value &&
    Array.isArray(value.layers)
  )
}

export interface MapLayersState {
  risk: boolean
  flood: boolean
  incidents: boolean
  historical: boolean
}

export function OperationsMap({
  roads,
  fastest,
  detour,
  avoided,
  incidents,
  historicalLandslides = empty,
  districtBoundaries = emptyGeoJson,
  completedRoute = emptyGeoJson,
  remainingRoute,
  highlightedSegment = emptyGeoJson,
  servicesGeoJson = emptyGeoJson,
  trafficSignalsGeoJson = emptyGeoJson,
  showLayers = { risk: true, flood: false, incidents: true, historical: false },
  terrain,
  riskAlert,
  selectedRouteKey = 'detour',
  userFix = null,
  headingArrowDeg = null,
  recordedTrack = [],
  autoFitRoute = true,
  cameraStateRef,
  onCameraReady,
  onTerrainActive,
  onViewport,
  onMapSelectPoint,
  onUserPanStart,
  onSelectServiceId,
  children,
}: {
  roads: Features
  fastest: Features
  detour: Features
  avoided: Features
  incidents: Features
  historicalLandslides?: Features
  districtBoundaries?: GeoJSON.FeatureCollection
  completedRoute?: GeoJSON.FeatureCollection
  remainingRoute?: GeoJSON.FeatureCollection
  highlightedSegment?: GeoJSON.FeatureCollection
  servicesGeoJson?: GeoJSON.FeatureCollection
  trafficSignalsGeoJson?: GeoJSON.FeatureCollection
  showLayers?: MapLayersState
  terrain: boolean
  riskAlert: number
  selectedRouteKey?: 'fastest' | 'detour'
  userFix?: ValidatedFix | null
  headingArrowDeg?: number | null
  recordedTrack?: readonly ValidatedFix[]
  autoFitRoute?: boolean
  cameraStateRef?: React.MutableRefObject<CameraSnapshot>
  onCameraReady?: (actions: MapCameraActions) => void
  onTerrainActive: (active: boolean) => void
  onViewport: (bounds: [number, number, number, number]) => void
  onMapSelectPoint?: (lon: number, lat: number) => void
  onUserPanStart?: () => void
  onSelectServiceId?: (placeId: string) => void
  children?: ReactNode
}) {
  const { resolvedTheme } = useTheme()
  const internalCamRef = useRef<CameraSnapshot>({ ...DEFAULT_CAMERA })
  const activeCamRef = cameraStateRef ?? internalCamRef
  const [remoteStyle, setRemoteStyle] = useState<StyleSpecification | null>(null)

  useEffect(() => {
    if (!allowRemoteBasemap) {
      setRemoteStyle(null)
      return
    }
    let current: AbortController | null = null
    const url = resolvedTheme === 'dark' ? cartoDark : cartoLight
    const refresh = () => {
      current?.abort()
      const request = new AbortController()
      current = request
      void fetch(url, { signal: request.signal, credentials: 'omit' })
        .then(async (response) => {
          if (!response.ok) throw new Error('Remote basemap unavailable')
          const data: unknown = await response.json()
          if (!isMapStyle(data)) throw new Error('Unexpected remote basemap style')
          if (request.signal.aborted || current !== request || !navigator.onLine) return
          setRemoteStyle({
            ...data,
            sources: {
              ...data.sources,
              'terrain-dem': {
                type: 'raster-dem',
                encoding: 'terrarium',
                tileSize: 256,
                maxzoom: 13,
                tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
                attribution: 'Terrain © Mapzen/AWS',
              },
            },
          })
        })
        .catch(() => {
          if (!request.signal.aborted && current === request) setRemoteStyle(null)
        })
    }
    const fallback = () => {
      current?.abort()
      current = null
      setRemoteStyle(null)
    }
    if (navigator.onLine) refresh()
    window.addEventListener('online', refresh)
    window.addEventListener('offline', fallback)
    return () => {
      current?.abort()
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', fallback)
    }
  }, [resolvedTheme])

  const localStyle = useMemo(() => corridorStyle(bounds, resolvedTheme), [resolvedTheme])
  const terrainActive = terrain && remoteStyle !== null
  useEffect(() => {
    onTerrainActive(terrainActive)
    return () => onTerrainActive(false)
  }, [terrainActive, onTerrainActive])

  const style = remoteStyle ?? localStyle
  const firstRoadLayerId = style.layers.find((layer) => layer.id === 'corridors' || layer.type === 'line')?.id
  const accuracyCircle = useMemo(() => buildAccuracyCircleFeature(userFix), [userFix])
  const trackGeoJson = useMemo(() => buildTrackGeoJson(recordedTrack), [recordedTrack])

  const primaryRouteColor = resolvedTheme === 'dark' ? '#2BB3B1' : '#028090'
  const secondaryRouteColor = resolvedTheme === 'dark' ? '#94A3B8' : '#64748B'
  const primaryRouteData = selectedRouteKey === 'fastest' ? fastest : detour
  const altRouteData = selectedRouteKey === 'fastest' ? detour : fastest

  const handleMove = useCallback(
    (evt: ViewStateChangeEvent) => {
      activeCamRef.current = {
        longitude: evt.viewState.longitude,
        latitude: evt.viewState.latitude,
        zoom: evt.viewState.zoom,
        bearing: evt.viewState.bearing,
        pitch: evt.viewState.pitch,
      }
    },
    [activeCamRef],
  )

  const handleMapClick = useCallback(
    (evt: MapLayerMouseEvent) => {
      const cluster = evt.features?.find((f) => f.layer?.id === 'service-clusters')
      if (cluster && cluster.geometry.type === 'Point') {
        const source = evt.target.getSource('nearby-services') as GeoJSONSource | undefined
        const id = Number(cluster.properties?.cluster_id)
        const [lon, lat] = cluster.geometry.coordinates
        if (source && Number.isFinite(id)) {
          void source.getClusterExpansionZoom(id).then((zoom) => {
            evt.target.easeTo({ center: [lon, lat], zoom, duration: 350 })
          }).catch(() => { /* style/source may have changed during expansion */ })
        }
        return
      }
      const feat = evt.features?.find((f) => f.layer?.id === 'service-points-circle' && f.properties?.placeId)
      if (feat && onSelectServiceId) {
        onSelectServiceId(String(feat.properties.placeId))
        return
      }
      if (onMapSelectPoint) {
        onMapSelectPoint(evt.lngLat.lng, evt.lngLat.lat)
      }
    },
    [onMapSelectPoint, onSelectServiceId],
  )

  return (
    <MapProvider>
      <Map
        id="operations"
        initialViewState={activeCamRef.current}
        minZoom={5}
        maxZoom={16}
        mapStyle={style}
        dragRotate={terrainActive || headingArrowDeg !== null}
        pitchWithRotate={terrainActive || headingArrowDeg !== null}
        interactiveLayerIds={['service-points-circle', 'service-clusters']}
        canvasContextAttributes={{ preserveDrawingBuffer: true, antialias: true }}
        terrain={terrainActive ? { source: 'terrain-dem', exaggeration: 1.25 } : undefined}
        onMove={handleMove}
        onDragStart={() => {
          onUserPanStart?.()
        }}
        onClick={handleMapClick}
        onLoad={(event) => {
          const b = event.target.getBounds()
          onViewport([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
        }}
        onMoveEnd={(event) => {
          const b = event.target.getBounds()
          onViewport([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
        }}
      >
        <NavigationControl position="bottom-right" showCompass={false} />
        <Source id="ner-districts" type="geojson" data={districtBoundaries}>
          <Layer
            id="ner-districts-fill"
            type="fill"
            beforeId={firstRoadLayerId}
            paint={{
              'fill-color': resolvedTheme === 'dark' ? '#141922' : '#F8FAFC',
              'fill-opacity': resolvedTheme === 'dark' ? 0.9 : 0.94,
            }}
          />
          <Layer
            id="ner-districts-outline"
            type="line"
            beforeId={firstRoadLayerId}
            paint={{
              'line-color': resolvedTheme === 'dark' ? '#2C3544' : '#CBD5E1',
              'line-opacity': 0.95,
              'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.75, 9, 1.35],
            }}
          />
        </Source>

        {terrain && remoteStyle !== null && (
          <Layer
            id="hillshade"
            source="terrain-dem"
            type="hillshade"
            beforeId={remoteStyle.layers.find((layer) => layer.type === 'line')?.id}
            paint={{ 'hillshade-exaggeration': 0.25 }}
          />
        )}

        {showLayers.risk && (
          <Source id="road-risk" type="geojson" data={roads}>
            <Layer
              id="road-risk-line"
              type="line"
              layout={{ 'line-join': 'round', 'line-cap': 'round' }}
              paint={{
                'line-color': riskColor(riskAlert, resolvedTheme),
                'line-opacity': resolvedTheme === 'dark' ? 0.56 : 0.52,
                'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.9, 11, 2.4],
              }}
            />
          </Source>
        )}

        {showLayers.flood && (
          <Source id="road-flood" type="geojson" data={roads}>
            <Layer
              id="road-flood-line"
              type="line"
              paint={{
                'line-color': [
                  'case',
                  ['>=', ['coalesce', ['get', 'flood_risk'], 0], 0.45],
                  resolvedTheme === 'dark' ? '#38BDF8' : '#0369A1',
                  resolvedTheme === 'dark' ? '#1E3A5F' : '#64748B',
                ],
                'line-opacity': ['case', ['>=', ['coalesce', ['get', 'flood_risk'], 0], 0.2], 0.82, 0.0],
                'line-width': 2.5,
              }}
            />
          </Source>
        )}

        {showLayers.historical && (
          <Source id="historical-coolr" type="geojson" data={historicalLandslides}>
            <Layer
              id="historical-coolr-pt"
              type="circle"
              paint={{
                'circle-color': resolvedTheme === 'dark' ? '#F59E0B' : '#B45309',
                'circle-radius': 3.5,
                'circle-opacity': 0.82,
                'circle-stroke-color': resolvedTheme === 'dark' ? '#101318' : '#FFFFFF',
                'circle-stroke-width': 0.8,
              }}
            />
          </Source>
        )}

        {/* Secondary alternative route: subdued slate dashed */}
        <Source id="alt-route" type="geojson" data={altRouteData}>
          <Layer
            id="alt-route-line"
            type="line"
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{
              'line-color': secondaryRouteColor,
              'line-width': 3.25,
              'line-opacity': 0.82,
              'line-dasharray': [2, 1.5],
            }}
          />
        </Source>

        {/* Primary selected route: crisp cartographic teal line with strong contrast casing */}
        <Source id="primary-route" type="geojson" data={remainingRoute ?? primaryRouteData}>
          <Layer
            id="primary-route-casing"
            type="line"
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{
              'line-color': resolvedTheme === 'dark' ? '#0B0E14' : '#FFFFFF',
              'line-width': 8.5,
              'line-opacity': 0.94,
            }}
          />
          <Layer
            id="primary-route-line"
            type="line"
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{
              'line-color': primaryRouteColor,
              'line-width': 5.2,
            }}
          />
        </Source>

        {/* Completed route portion rendered distinctly desaturated */}
        <Source id="completed-route" type="geojson" data={completedRoute}>
          <Layer
            id="completed-route-line"
            type="line"
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{
              'line-color': resolvedTheme === 'dark' ? '#475569' : '#94A3B8',
              'line-width': 4.4,
              'line-opacity': 0.72,
            }}
          />
        </Source>

        {/* Highlighted maneuver / preview step road segment */}
        <Source id="highlighted-segment" type="geojson" data={highlightedSegment}>
          <Layer
            id="highlighted-segment-line"
            type="line"
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{
              'line-color': resolvedTheme === 'dark' ? '#FBBF24' : '#D97706',
              'line-width': 7.5,
              'line-opacity': 0.95,
            }}
          />
        </Source>

        {/* Optional Clustered Essential Services Layer */}
        <Source
          id="nearby-services"
          type="geojson"
          data={servicesGeoJson}
          cluster
          clusterMaxZoom={13}
          clusterRadius={42}
        >
          <Layer
            id="service-clusters"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-color': resolvedTheme === 'dark' ? '#0EA5E9' : '#0284C7',
              'circle-radius': ['step', ['get', 'point_count'], 14, 15, 18, 50, 22],
              'circle-opacity': 0.85,
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 1.5,
            }}
          />
          {style.glyphs && <Layer
            id="service-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-field': ['get', 'point_count_abbreviated'],
              'text-size': 11,
            }}
            paint={{ 'text-color': '#FFFFFF' }}
          />}
          <Layer
            id="service-points-circle"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-color': [
                'coalesce',
                ['get', 'markerColor'],
                [
                  'match',
                  ['get', 'category'],
                  'emergency', '#DC2626',
                  'healthcare', '#E11D48',
                  'vehicle', '#0284C7',
                  'food_stay', '#0D9488',
                  'communication', '#7C3AED',
                  '#475569',
                ],
              ],
              'circle-radius': 7.5,
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 2,
            }}
          />
        </Source>

        {/* Mapped OSM Traffic Signals / Controls Layer */}
        <Source id="osm-traffic-signals" type="geojson" data={trafficSignalsGeoJson}>
          <Layer
            id="traffic-signals-dot"
            type="circle"
            paint={{
              'circle-color': '#F59E0B',
              'circle-radius': 5,
              'circle-stroke-color': '#1E293B',
              'circle-stroke-width': 1.5,
            }}
          />
        </Source>

        <Source id="avoided" type="geojson" data={avoided}>
          <Layer
            id="avoided-line"
            type="line"
            paint={{
              'line-color': resolvedTheme === 'dark' ? '#FBBF24' : '#B45309',
              'line-width': 4,
              'line-dasharray': [1, 1],
            }}
          />
        </Source>

        {showLayers.incidents && (
          <Source id="incidents" type="geojson" data={incidents}>
            <Layer
              id="incident-core"
              type="circle"
              paint={{
                'circle-color': [
                  'case',
                  ['==', ['get', 'passability'], 'blocked'],
                  resolvedTheme === 'dark' ? '#F87171' : '#B91C1C',
                  ['==', ['get', 'passability'], 'passable'],
                  resolvedTheme === 'dark' ? '#34D399' : '#15803D',
                  resolvedTheme === 'dark' ? '#FBBF24' : '#B45309',
                ],
                'circle-radius': 5.5,
                'circle-stroke-color': resolvedTheme === 'dark' ? '#101318' : '#FFFFFF',
                'circle-stroke-width': 1.5,
              }}
            />
          </Source>
        )}

        {/* Personal tracking recorded path */}
        <Source id="user-track" type="geojson" data={trackGeoJson}>
          <Layer
            id="user-track-line"
            type="line"
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{
              'line-color': '#00A896',
              'line-width': 3.5,
            }}
          />
        </Source>

        {/* GPS accuracy circle + user position dot */}
        <Source id="user-accuracy" type="geojson" data={accuracyCircle}>
          <Layer
            id="user-accuracy-fill"
            type="fill"
            paint={{
              'fill-color': '#00A896',
              'fill-opacity': 0.16,
            }}
          />
          <Layer
            id="user-accuracy-ring"
            type="line"
            paint={{
              'line-color': '#00A896',
              'line-width': 1.25,
              'line-opacity': 0.75,
            }}
          />
        </Source>

        {userFix && (
          <Marker longitude={userFix.lon} latitude={userFix.lat} style={{ zIndex: 7 }}>
            <div
              role="img"
              title={`My location (±${Math.round(userFix.accuracyM)}m, ${userFix.source})`}
              aria-label="Current device location"
              data-lon={userFix.lon} data-lat={userFix.lat} data-fix-timestamp={userFix.timestampMs}
              className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-[var(--surface)] bg-[var(--location-selected)] shadow-[var(--shadow-md)]"
              style={{
                transform: `rotate(${Math.round(headingArrowDeg ?? userFix.headingDeg ?? 0)}deg)`,
                transition: 'transform 180ms ease-out',
              }}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 2L13 13L8 10.5L3 13L8 2Z" fill="#FFFFFF" />
              </svg>
            </div>
          </Marker>
        )}

        {children}
        <MapAuditBridge planned={primaryRouteData} />
        <FitRoute
          fastest={fastest}
          detour={detour}
          remaining={remainingRoute ?? emptyGeoJson}
          completed={completedRoute}
          enabled={autoFitRoute}
        />
        <CameraControllerBridge
          onReady={onCameraReady}
          cameraRef={activeCamRef}
          fastest={fastest}
          detour={detour}
          remaining={remainingRoute ?? emptyGeoJson}
          completed={completedRoute}
        />
      </Map>
    </MapProvider>
  )
}
