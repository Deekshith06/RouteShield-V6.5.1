import { remainingWeatherCheckpoints } from "./previewPlayback"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  api,
  empty,
  fetchDistrictBoundaries,
  fetchHistoricalLandslides,
  fetchIncidentQueue,
  fetchLiveTelemetry,
  fetchRecommendations,
  fetchRegisteredDevices,
  fetchRegions,
  fetchSystemMetrics,
  hubs,
  isDistricts,
  isFeatures,
  isRoads,
  isStatus,
  loginOperator,
  logoutOperator,
  requestRoute,
  type Aversion,
  type DistrictScore,
  type Features,
  type Hub,
  type IncidentQueueItem,
  type LiveTelemetryRecord,
  type LogisticsRecommendations,
  type RegionPackInfo,
  type RegisteredDeviceRecord,
  type RoadsResponse,
  type RouteResponse,
  type RoutingMode,
  type Status,
  type SystemMetricsSummary,
} from './api'
import {
  clearAuthSession,
  getAuthSession,
  onAuthSessionChange,
  setAuthSession,
  type OperatorSession,
} from './authSession'
import {
  diagnoseConnection,
  type ConnectionDiagnostic,
  type LocalDatabaseState,
  type OperatingConnectivityMode,
} from './connectivityMode'
import { db, getBrowserOfflineCapabilities, type BrowserOfflineCapabilities } from './db'
import {
  DEFAULT_VERIFIED_EMERGENCY_DIRECTORY,
  loadEmergencyDirectory,
  saveEmergencyDirectory,
  type EmergencyDirectoryBundle,
} from './emergencyDirectory'
import { GpsDiagnosticsController, type DiagnosticState, type ValidatedFix } from './gpsDiagnostics'
import { attachVerifiedLandmarksToSteps, type EssentialPlaceRecord } from './landmarkNavigation'
import { DEFAULT_CAMERA, type CameraSnapshot, type MapLayersState } from './MapCanvas'
import { RoadMapMatcher, type MatchedState } from './mapMatching'
import { offlineDownloadManager, type DownloadJobState } from './offlineDownloadManager'
import { OfflineRoutingClient } from './offlineNavigationEngine'
import type { OfflineEdge, OfflineRouteResult } from './offlineRouter'
import { loadAllEssentialPlacesMerged, loadEssentialPlacesBundle, OfflinePlaceSearchIndex } from './offlineSearch'
import {
  deleteRegionPack,
  listStoredRegionPacks,
  loadRegionPack,
  repairEssentialPlacesStore,
  runOfflineReadinessCheck,
  type OfflineReadinessReport,
  type StoredRegionPackMeta,
} from './offlineStorage'
import { provisioningCoordinator } from './provisioningCoordinator'
import {
  UNAVAILABLE_BROWSER_SNAPSHOT,
  type SatelliteDiagnosticSnapshot,
} from './satelliteDiagnostics'
import {
  buildTurnSteps,
  geojsonFeaturesToOfflineEdges,
  TurnNavigator,
  type NavigationProgress,
  type TurnStep,
} from './turnByTurn'
import { useTelematics } from './useTelematics'
import {
  fetchCorridorWeather,
  loadCachedImagery,
  loadCachedJunctions,
  junctionCacheStatus,
  syncOfflineJunctionsAndImagery,
  type CorridorImageryRecord,
  type CorridorWeatherResponse,
  type JunctionControlRecord,
} from './weatherClient'

import {
  DEFAULT_SERVICE_LAYERS,
  SERVICE_LAYER_KEYS,
  type ServiceLayerKey,
  type ServiceLayerScope,
} from './serviceLayersCatalog'
import {
  getVerifiedLocalAiRuntimeState,
  installOptionalWebLlmModel,
  verifyClassifierReadiness,
} from './localAiClient'

export {
  DEFAULT_SERVICE_LAYERS,
  SERVICE_LAYER_KEYS,
  type ServiceLayerKey,
  type ServiceLayerScope,
} from './serviceLayersCatalog'

export type CameraMode = 'heading_up' | 'north_up' | 'overview' | 'free'

export type CapabilityInstallPhase =
  | 'not_installed'
  | 'downloading'
  | 'verifying'
  | 'initializing'
  | 'ready'
  | 'unsupported'
  | 'failed'

export interface AiCapabilityReadiness {
  essentialData: CapabilityInstallPhase
  offlineSearch: CapabilityInstallPhase
  lightweightClassifier: CapabilityInstallPhase
  conversationalModel: CapabilityInstallPhase
  voiceRecognition: CapabilityInstallPhase
  voiceOutput: CapabilityInstallPhase
  conversationalDetail: string
  conversationalPercent: number
}

export interface RouteWaypoint {
  id: string
  label: string
  lon: number
  lat: number
}

export interface PendingRouteReplace {
  kind: 'navigate' | 'add_stop'
  label: string
  lon: number
  lat: number
  mode?: RoutingMode
}

export type NavView =
  | 'map'
  | 'directions'
  | 'offline'
  | 'tracking'
  | 'satellites'
  | 'reports'
  | 'operations'
  | 'settings'

export function viewFromPathname(pathname: string): NavView {
  const clean = pathname.replace(/\/$/, '')
  if (clean === '/offline-map' || clean === '/offline') return 'offline'
  if (clean === '/field-report' || clean === '/field') return 'reports'
  if (clean === '/tracking') return 'tracking'
  if (clean === '/satellites') return 'satellites'
  if (clean === '/directions') return 'directions'
  if (clean === '/operations') return 'operations'
  if (clean === '/settings') return 'settings'
  return 'map'
}

export function pathnameForView(view: NavView): string {
  switch (view) {
    case 'offline':
      return '/offline-map'
    case 'reports':
      return '/field-report'
    case 'tracking':
      return '/tracking'
    case 'satellites':
      return '/satellites'
    case 'directions':
      return '/directions'
    case 'operations':
      return '/operations'
    case 'settings':
      return '/settings'
    default:
      return '/'
  }
}

interface AppContextValue {
  view: NavView
  navigate: (view: NavView) => void
  online: boolean
  connectivityMode: OperatingConnectivityMode
  connectionDiagnostic: ConnectionDiagnostic
  browserCaps: BrowserOfflineCapabilities

  // Backend status & GIS overlays
  status: Status | null
  connectionError: string
  revision: number
  geography: number
  ready: boolean
  viewport: [number, number, number, number]
  setViewport: (b: [number, number, number, number]) => void
  visibleRoads: RoadsResponse | null
  roadError: string
  incidents: Features
  historical: Features
  districtBoundaries: GeoJSON.FeatureCollection
  districts: DistrictScore[]
  recommendations: LogisticsRecommendations | null
  metrics: SystemMetricsSummary | null

  // Map & layers
  layers: MapLayersState
  setLayers: React.Dispatch<React.SetStateAction<MapLayersState>>
  serviceLayers: Record<ServiceLayerKey, boolean>
  serviceLayerScope: ServiceLayerScope
  setServiceLayerScope: (s: ServiceLayerScope) => void
  toggleServiceLayer: (key: ServiceLayerKey) => void
  activateServiceOverlay: (keys: ServiceLayerKey[], scope?: ServiceLayerScope) => void
  hideAllServiceLayers: () => void
  restorePreviousServiceLayers: () => void
  canRestoreServiceLayers: boolean
  selectedMapFacility: EssentialPlaceRecord | null
  setSelectedMapFacility: (p: EssentialPlaceRecord | null) => void
  assistantHighlights: EssentialPlaceRecord[]
  setAssistantHighlights: (places: EssentialPlaceRecord[]) => void
  swRevision: string
  swUpdateAvailable: boolean
  applySwUpdate: () => Promise<void>
  aiReadiness: AiCapabilityReadiness
  refreshAiReadiness: () => Promise<void>
  installOfflineAiAssistant: () => Promise<{ ok: boolean; message: string }>
  cameraMode: CameraMode
  setCameraMode: (m: CameraMode) => void
  recenterNavigationCamera: () => void
  terrain: boolean
  setTerrain: React.Dispatch<React.SetStateAction<boolean>>
  terrainActive: boolean
  setTerrainActive: (v: boolean) => void
  cameraStateRef: React.MutableRefObject<CameraSnapshot>

  // Weather, Junctions & Imagery (V6)
  corridorWeather: CorridorWeatherResponse | null
  weatherLoading: boolean
  refreshCorridorWeather: (force?: boolean) => Promise<void>
  junctionStatus: ReturnType<typeof junctionCacheStatus>
  offlineJunctions: JunctionControlRecord[]
  offlineImagery: CorridorImageryRecord[]

  // Route planning (online + offline worker)
  origin: Hub
  setOrigin: (h: Hub) => void
  destination: Hub
  setDestination: (h: Hub) => void
  aversion: Aversion
  setAversion: (a: Aversion) => void
  routingMode: RoutingMode
  setRoutingMode: (m: RoutingMode) => void
  selectedRouteKey: 'fastest' | 'detour'
  setSelectedRouteKey: (k: 'fastest' | 'detour') => void
  weightT: string
  setWeightT: (v: string) => void
  heightM: string
  setHeightM: (v: string) => void
  scenario: boolean
  setScenario: (v: boolean) => void
  rain: number
  setRain: (v: number) => void
  scenarioRain: number | null
  route: RouteResponse | null
  routeError: string
  calculating: boolean
  offlineRoute: OfflineRouteResult | null
  offlineRouteError: string | null
  computeActiveOfflineRoute: (fromHub?: Hub, toHub?: Hub) => Promise<void>
  activeRouteEdges: OfflineEdge[]
  customDestLabel: string | null
  activeStopLabel: string | null
  waypoints: RouteWaypoint[]
  pendingRouteReplace: PendingRouteReplace | null
  confirmPendingRouteReplace: () => Promise<void>
  cancelPendingRouteReplace: () => void
  routeToCoordinates: (targetPos: { lon: number; lat: number }, label: string, mode?: RoutingMode, confirmed?: boolean) => Promise<void>
  addStopToCoordinates: (stopPos: { lon: number; lat: number }, label: string, confirmed?: boolean) => Promise<void>
  focusedPlace: { lon: number; lat: number; name: string; category?: string } | null
  focusPlaceOnMap: (place: { lon: number; lat: number; name: string; category?: string } | null) => void

  // Complete Route Preview (strictly isolated from live GPS/telemetry)
  previewActive: boolean
  previewStepIndex: number
  previewCursor: number
  previewPlaying: boolean
  previewSpeed: 1 | 2 | 4
  openPreview: (startIndex?: number) => void
  closePreview: () => void
  stepPreview: (delta: number) => void
  setPreviewStepIndex: React.Dispatch<React.SetStateAction<number>>
  setPreviewPlaying: React.Dispatch<React.SetStateAction<boolean>>
  setPreviewSpeed: (spd: 1 | 2 | 4) => void

  // Turn-by-turn navigation & map matching
  navigating: boolean
  navigationPaused: boolean
  startNavigation: () => void
  pauseNavigation: () => void
  resumeNavigation: () => void
  stopNavigation: () => void
  steps: TurnStep[]
  navProgress: NavigationProgress | null
  matchedState: MatchedState | null
  voiceEnabled: boolean
  setVoiceEnabled: (v: boolean) => void
  tunnelTestActive: boolean
  stepTunnelDeadReckoning: () => void
  confirmLandmark: (stepId: string) => void
  injectControlledPositionFix: (fix: { lon: number; lat: number; accuracyM: number; headingDeg?: number | null; speedMps?: number | null; timestampMs?: number }) => void
  placesIndex: OfflinePlaceSearchIndex
  placesStatus: LocalDatabaseState
  placesError: string
  refreshPlacesIndex: () => Promise<void>
  repairPlacesDatabase: (region?: string) => Promise<void>
  emergencyDirectory: EmergencyDirectoryBundle

  // Offline download manager & readiness
  regions: RegionPackInfo[]
  storedPacks: StoredRegionPackMeta[]
  loadedRegion: string | null
  downloadJobs: DownloadJobState[]
  activatePack: (regionId: string) => Promise<void>
  removePack: (regionId: string) => Promise<void>
  refreshPacks: () => Promise<StoredRegionPackMeta[]>
  readiness: OfflineReadinessReport | null
  checkReadiness: () => Promise<OfflineReadinessReport>
  routingWorkerClient: OfflineRoutingClient

  // GPS & Personal tracking
  gpsController: GpsDiagnosticsController
  gpsState: DiagnosticState
  gpsTrack: readonly import('./gpsDiagnostics').ValidatedFix[]
  followLocation: boolean
  setFollowLocation: (v: boolean) => void
  satelliteSnapshot: SatelliteDiagnosticSnapshot
  setSatelliteSnapshot: (snap: SatelliteDiagnosticSnapshot) => void

  // Live & simulated fleet telemetry + Auth
  fleet: ReturnType<typeof useTelematics>
  authSession: OperatorSession | null
  login: (username: string, password: string) => Promise<OperatorSession>
  logout: () => Promise<void>
  registeredDevices: RegisteredDeviceRecord[]
  liveTelemetry: LiveTelemetryRecord[]
  refreshLiveTelemetry: () => Promise<void>
  incidentQueue: IncidentQueueItem[]
  refreshIncidentQueue: () => Promise<void>
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<NavView>(() => viewFromPathname(window.location.pathname))
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
  const [connectivityMode, setConnectivityMode] = useState<OperatingConnectivityMode>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'OFFLINE' : 'ONLINE',
  )
  const [connectionDiagnostic, setConnectionDiagnostic] = useState<ConnectionDiagnostic>(() =>
    diagnoseConnection({
      navigatorOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
      apiReachable: true,
      probeLatencyMs: null,
      consecutiveFailures: 0,
    }),
  )
  const consecutiveApiFailuresRef = useRef(0)
  const [placesIndex, setPlacesIndex] = useState<OfflinePlaceSearchIndex>(() => new OfflinePlaceSearchIndex([]))
  const [placesStatus, setPlacesStatus] = useState<LocalDatabaseState>('loading')
  const [placesError, setPlacesError] = useState('')
  const [emergencyDirectory, setEmergencyDirectory] = useState<EmergencyDirectoryBundle>(() =>
    loadEmergencyDirectory(),
  )
  const [customDestCoords, setCustomDestCoords] = useState<{ lon: number; lat: number } | null>(null)
  const [customDestLabel, setCustomDestLabel] = useState<string | null>(null)
  const [activeStopLabel, setActiveStopLabel] = useState<string | null>(null)
  const [waypoints, setWaypoints] = useState<RouteWaypoint[]>([])
  const waypointsRef = useRef<RouteWaypoint[]>([])
  useEffect(() => {
    waypointsRef.current = waypoints
  }, [waypoints])
  const [pendingRouteReplace, setPendingRouteReplace] = useState<PendingRouteReplace | null>(null)
  const [focusedPlace, setFocusedPlace] = useState<{ lon: number; lat: number; name: string; category?: string } | null>(null)
  const browserCaps = useMemo(() => getBrowserOfflineCapabilities(), [])

  const [serviceLayers, setServiceLayers] = useState<Record<ServiceLayerKey, boolean>>(() => ({ ...DEFAULT_SERVICE_LAYERS, hospital: true, fuel: true }))
  const prevServiceLayersRef = useRef<Record<ServiceLayerKey, boolean> | null>(null)
  const [canRestoreServiceLayers, setCanRestoreServiceLayers] = useState(false)
  const [serviceLayerScope, setServiceLayerScope] = useState<ServiceLayerScope>('viewport')
  const [selectedMapFacility, setSelectedMapFacility] = useState<EssentialPlaceRecord | null>(null)
  const [cameraMode, setCameraMode] = useState<CameraMode>('north_up')

  const [corridorWeather, setCorridorWeather] = useState<CorridorWeatherResponse | null>(null)
  const [weatherLoading, setWeatherLoading] = useState(false)
  const [junctionStatus, setJunctionStatus] = useState(junctionCacheStatus)
  const [offlineJunctions, setOfflineJunctions] = useState<JunctionControlRecord[]>(() => loadCachedJunctions())
  const [offlineImagery, setOfflineImagery] = useState<CorridorImageryRecord[]>(() => loadCachedImagery())

  const [previewActive, setPreviewActive] = useState(false)
  const [previewCursor, setPreviewCursor] = useState(0)
  const previewStepIndex = Math.floor(previewCursor)
  const setPreviewStepIndex = useCallback((value: React.SetStateAction<number>) => {
    setPreviewCursor((previous) => typeof value === 'function' ? value(Math.floor(previous)) : value)
  }, [])
  const [previewPlaying, setPreviewPlaying] = useState(false)
  const [previewSpeed, setPreviewSpeed] = useState<1 | 2 | 4>(1)
  const [navigationPaused, setNavigationPaused] = useState(false)
  const [assistantHighlights, setAssistantHighlights] = useState<EssentialPlaceRecord[]>([])
  const [swRevision, setSwRevision] = useState<string>(() =>
    typeof window !== 'undefined' ? (window.__ROUTESHIELD_SW_STATE__?.revision ?? 'dev') : 'ssr',
  )
  const [swUpdateAvailable, setSwUpdateAvailable] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean(window.__ROUTESHIELD_SW_STATE__?.updateAvailable) : false,
  )
  const [aiReadiness, setAiReadiness] = useState<AiCapabilityReadiness>({
    essentialData: 'not_installed',
    offlineSearch: 'not_installed',
    lightweightClassifier: 'initializing',
    conversationalModel: 'not_installed',
    voiceRecognition: browserCaps.speechSynthesis ? 'ready' : 'unsupported',
    voiceOutput: browserCaps.speechSynthesis ? 'ready' : 'unsupported',
    conversationalDetail: 'Checking local AI model status…',
    conversationalPercent: 0,
  })

  useEffect(() => {
    if (typeof window === 'undefined') return
    const syncSw = () => {
      const st = window.__ROUTESHIELD_SW_STATE__
      if (st) {
        setSwRevision(st.revision)
        setSwUpdateAvailable(st.updateAvailable)
      }
    }
    syncSw()
    window.addEventListener('routeshield-sw-state', syncSw)
    return () => window.removeEventListener('routeshield-sw-state', syncSw)
  }, [])

  const applySwUpdate = useCallback(async () => {
    const fn = typeof window !== 'undefined' ? window.__ROUTESHIELD_SW_STATE__?.applyUpdate : undefined
    if (fn) await fn()
  }, [])

  const refreshAiReadiness = useCallback(async () => {
    const clf = await verifyClassifierReadiness().catch(() => ({ ready: false, detail: 'Missing' }))
    const slm = await getVerifiedLocalAiRuntimeState().catch(() => ({
      ready: false,
      weightsCached: false,
      selfTestPassed: false,
      detail: 'Unavailable',
    }))
    const hasRecog =
      typeof window !== 'undefined' &&
      ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)
    setAiReadiness((prev) => ({
      essentialData:
        placesStatus === 'loading'
          ? 'downloading'
          : placesStatus === 'corrupt'
            ? 'failed'
            : placesIndex.size > 0
              ? 'ready'
              : 'not_installed',
      offlineSearch:
        placesIndex.size > 0
          ? 'ready'
          : placesStatus === 'corrupt'
            ? 'failed'
            : 'not_installed',
      lightweightClassifier: clf.ready ? 'ready' : 'failed',
      conversationalModel:
        prev.conversationalModel === 'downloading' ||
        prev.conversationalModel === 'verifying' ||
        prev.conversationalModel === 'initializing'
          ? prev.conversationalModel
          : slm.ready
            ? 'ready'
            : slm.weightsCached
              ? 'failed'
              : 'not_installed',
      voiceRecognition: hasRecog ? 'ready' : 'unsupported',
      voiceOutput: browserCaps.speechSynthesis ? 'ready' : 'unsupported',
      conversationalDetail: slm.detail,
      conversationalPercent: slm.ready ? 100 : prev.conversationalPercent,
    }))
  }, [browserCaps.speechSynthesis, placesIndex.size, placesStatus])

  useEffect(() => {
    void refreshAiReadiness()
  }, [refreshAiReadiness])

  const installOfflineAiAssistant = useCallback(async () => {
    setAiReadiness((prev) => ({
      ...prev,
      conversationalModel: 'downloading',
      conversationalPercent: 5,
      conversationalDetail: 'Fetching offline Q4 ONNX manifest...',
    }))
    const res = await installOptionalWebLlmModel((pct, text) => {
      const nextPhase: CapabilityInstallPhase =
        pct >= 90 ? 'initializing' : text.toLowerCase().includes('verify') ? 'verifying' : 'downloading'
      setAiReadiness((prev) => ({
        ...prev,
        conversationalModel: nextPhase,
        conversationalPercent: pct,
        conversationalDetail: text,
      }))
    })
    setAiReadiness((prev) => ({
      ...prev,
      conversationalModel: res.ok ? 'ready' : 'failed',
      conversationalPercent: res.ok ? 100 : prev.conversationalPercent,
      conversationalDetail: res.message,
    }))
    return res
  }, [])

  const toggleServiceLayer = useCallback((key: ServiceLayerKey) => {
    setServiceLayers((prev) => ({ ...prev, [key]: !prev[key] }))
  }, [])

  const activateServiceOverlay = useCallback(
    (keys: ServiceLayerKey[], scope?: ServiceLayerScope) => {
      if (keys.length === 0) return
      setServiceLayers((prev) => {
        const next = { ...prev }
        for (const k of keys) next[k] = true
        return next
      })
      if (scope) setServiceLayerScope(scope)
    },
    [],
  )

  const hideAllServiceLayers = useCallback(() => {
    setServiceLayers((prev) => {
      if (Object.values(prev).some(Boolean)) {
        prevServiceLayersRef.current = { ...prev }
        setCanRestoreServiceLayers(true)
      }
      return { ...DEFAULT_SERVICE_LAYERS }
    })
  }, [])

  const restorePreviousServiceLayers = useCallback(() => {
    if (prevServiceLayersRef.current) {
      setServiceLayers({ ...prevServiceLayersRef.current })
      setCanRestoreServiceLayers(false)
    }
  }, [])

  const navigate = useCallback((next: NavView) => {
    setView(next)
    const targetPath = pathnameForView(next)
    if (window.location.pathname !== targetPath) {
      window.history.pushState({ view: next }, '', targetPath)
    }
  }, [])

  const focusPlaceOnMap = useCallback(
    (place: { lon: number; lat: number; name: string; category?: string } | null) => {
      setFocusedPlace(place)
      if (place) {
        navigate('map')
      }
    },
    [navigate],
  )

  useEffect(() => {
    const onPop = () => setView(viewFromPathname(window.location.pathname))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    const onOnline = () => {
      setOnline(true)
      setConnectivityMode('DEGRADED_CONNECTION')
    }
    const onOffline = () => {
      setOnline(false)
      setConnectivityMode('OFFLINE')
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  // Persistent Map & Layer State (survives theme switches cleanly)
  const cameraStateRef = useRef<CameraSnapshot>({ ...DEFAULT_CAMERA })
  const [viewport, setViewport] = useState<[number, number, number, number]>([88.0, 21.9, 97.5, 29.5])
  const [layers, setLayers] = useState<MapLayersState>({
    risk: true,
    flood: false,
    incidents: true,
    historical: false,
  })
  const [terrain, setTerrain] = useState(false)
  const [terrainActive, setTerrainActive] = useState(false)

  // Status & Overlays
  const [status, setStatus] = useState<Status | null>(null)
  const [connectionError, setConnectionError] = useState('')
  const [poll, setPoll] = useState(0)
  const [expiry, setExpiry] = useState(0)
  const [roadResult, setRoadResult] = useState<{ key: string; data: RoadsResponse } | null>(null)
  const [roadFailure, setRoadFailure] = useState<{ key: string; message: string } | null>(null)
  const [incidents, setIncidents] = useState<Features>(empty)
  const [historical, setHistorical] = useState<Features>(empty)
  const [districtBoundaries, setDistrictBoundaries] = useState<GeoJSON.FeatureCollection>({
    type: 'FeatureCollection',
    features: [],
  })
  const [districts, setDistricts] = useState<DistrictScore[]>([])
  const [recommendations, setRecommendations] = useState<LogisticsRecommendations | null>(null)
  const [metrics, setMetrics] = useState<SystemMetricsSummary | null>(null)
  const [regions, setRegions] = useState<RegionPackInfo[]>([])

  // Fleet WebSocket
  const fleet = useTelematics()
  const revision = Math.max(status?.revision ?? 0, fleet.frame?.revision ?? 0)
  const geography = status?.geography_generation ?? -1
  const ready = Boolean(status?.edges)

  // Auth & Operator State
  const [authSession, setAuthSessionState] = useState<OperatorSession | null>(() => getAuthSession())
  const [registeredDevices, setRegisteredDevices] = useState<RegisteredDeviceRecord[]>([])
  const [liveTelemetry, setLiveTelemetry] = useState<LiveTelemetryRecord[]>([])
  const [incidentQueue, setIncidentQueue] = useState<IncidentQueueItem[]>([])

  useEffect(() => onAuthSessionChange(() => setAuthSessionState(getAuthSession())), [])

  // Single long-lived GPS Controller & Map Matcher & Worker Routing Client
  const gpsController = useMemo(() => new GpsDiagnosticsController(), [])
  const [gpsState, setGpsState] = useState<DiagnosticState>(() => gpsController.snapshot())
  const [followLocation, setFollowLocation] = useState(false)
  const [satelliteSnapshot, setSatelliteSnapshot] = useState<SatelliteDiagnosticSnapshot>(
    UNAVAILABLE_BROWSER_SNAPSHOT,
  )

  const routingWorkerClient = useMemo(() => new OfflineRoutingClient(true), [])
  const matcherRef = useRef(new RoadMapMatcher())
  const navigatorRef = useRef<TurnNavigator | null>(null)
  const [voiceEnabled, setVoiceEnabled] = useState(false)
  const voiceRef = useRef(voiceEnabled)
  useEffect(() => {
    voiceRef.current = voiceEnabled
  }, [voiceEnabled])

  const [navigating, setNavigating] = useState(false)
  const [steps, setSteps] = useState<TurnStep[]>([])
  const [navProgress, setNavProgress] = useState<NavigationProgress | null>(null)
  const [matchedState, setMatchedState] = useState<MatchedState | null>(null)
  const [tunnelTestActive, setTunnelTestActive] = useState(false)

  const routeRequestGeneration = useRef(0)
  const pendingManualRoute = useRef<number | null>(null)
  const pendingAutoReroute = useRef<number | null>(null)
  const [navigationEdges, setNavigationEdges] = useState<OfflineEdge[]>([])
  const [origin, setOriginState] = useState<Hub>('Guwahati')
  const [destination, setDestinationState] = useState<Hub>('Imphal')
  const [aversion, setAversionState] = useState<Aversion>('balanced')
  const [routingMode, setRoutingModeState] = useState<RoutingMode>('risk_weighted')
  const [selectedRouteKey, setSelectedRouteKeyState] = useState<'fastest' | 'detour'>('detour')
  const selectedRouteRef = useRef<'fastest' | 'detour'>('detour')
  const [weightT, setWeightTState] = useState('')
  const [heightM, setHeightMState] = useState('')
  const [scenario, setScenario] = useState(false)
  const [rain, setRain] = useState(110)

  const setOrigin = useCallback((h: Hub) => { if (navigatingRef.current) return; routeRequestGeneration.current++; setOriginState(h); setOfflineRoute(null); setCustomDestCoords(null); setCustomDestLabel(null); setWaypoints([]); waypointsRef.current=[]; setActiveStopLabel(null) }, [])
  const setDestination = useCallback((h: Hub) => { if (navigatingRef.current) return; routeRequestGeneration.current++; setDestinationState(h); setOfflineRoute(null); setCustomDestCoords(null); setCustomDestLabel(null); setWaypoints([]); waypointsRef.current=[]; setActiveStopLabel(null) }, [])
  const setSelectedRouteKey = useCallback((key: 'fastest' | 'detour') => { if (navigatingRef.current) return; routeRequestGeneration.current++; selectedRouteRef.current=key; setSelectedRouteKeyState(key) }, [])
  const setAversion = useCallback((value: Aversion) => { if (navigatingRef.current) return; routeRequestGeneration.current++; setAversionState(value) }, [])
  const setRoutingMode = useCallback((value: RoutingMode) => { if (navigatingRef.current) return; routeRequestGeneration.current++; setRoutingModeState(value) }, [])
  const setWeightT = useCallback((value: string) => { if (navigatingRef.current) return; routeRequestGeneration.current++; setWeightTState(value) }, [])
  const setHeightM = useCallback((value: string) => { if (navigatingRef.current) return; routeRequestGeneration.current++; setHeightMState(value) }, [])
  const routeRevRef = useRef(1)
  const lastRerouteAtRef = useRef(0)
  useEffect(() => { routeRequestGeneration.current++; pendingManualRoute.current = null }, [authSession?.access_token])

  const refreshPlacesIndex = useCallback(async () => {
    setPlacesStatus((prev) => (prev === 'ready' ? 'ready' : 'loading'))
    try {
      const merged = await loadAllEssentialPlacesMerged()
      if (merged.places.length > 0) {
        setPlacesIndex(new OfflinePlaceSearchIndex(merged.places))
        setPlacesStatus('ready')
        setPlacesError('')
      } else {
        setPlacesIndex(new OfflinePlaceSearchIndex([]))
        setPlacesStatus('missing')
        setPlacesError('')
      }
    } catch (err) {
      setPlacesIndex(new OfflinePlaceSearchIndex([]))
      setPlacesStatus('corrupt')
      setPlacesError(err instanceof Error ? err.message : 'Unable to read local essential places database.')
    }
    setEmergencyDirectory(loadEmergencyDirectory())
  }, [])

  const repairPlacesDatabase = useCallback(
    async (region = 'ner-all') => {
      setPlacesStatus('loading')
      setPlacesError('')
      try {
        await repairEssentialPlacesStore(region)
        await refreshPlacesIndex()
      } catch (err) {
        setPlacesStatus('corrupt')
        setPlacesError(err instanceof Error ? err.message : 'Essential places repair failed.')
        throw err
      }
    },
    [refreshPlacesIndex],
  )

  useEffect(() => {
    void refreshPlacesIndex()
  }, [refreshPlacesIndex])

  const computeMultiLegRoute = useCallback(
    async (
      pts: Array<{ lon: number; lat: number }>,
      opts?: { mode?: RoutingMode; explanation?: string },
    ): Promise<OfflineRouteResult | null> => {
      if (pts.length < 2) return null
      const useMode = opts?.mode ?? routingMode
      const wNum = Number(weightT)
      const hNum = Number(heightM)
      const vehicleWeightT = Number.isFinite(wNum) && wNum > 0 ? wNum : null
      const vehicleHeightM = Number.isFinite(hNum) && hNum > 0 ? hNum : null

      if (pts.length === 2) {
        return routingWorkerClient.computeRoute({
          origin: pts[0],
          destination: pts[1],
          mode: useMode,
          riskAversion: aversion,
          vehicleWeightT,
          vehicleHeightM,
        })
      }

      const combinedDetourEdges: OfflineEdge[] = []
      const combinedFastestEdges: OfflineEdge[] = []
      let detourDist = 0
      let detourEta = 0
      let detourCost = 0
      let detourUnk = 0
      let fastDist = 0
      let fastEta = 0
      let fastCost = 0
      let fastUnk = 0
      let firstRes: OfflineRouteResult | null = null
      let lastRes: OfflineRouteResult | null = null

      for (let i = 0; i < pts.length - 1; i += 1) {
        const leg = await routingWorkerClient.computeRoute({
          origin: pts[i],
          destination: pts[i + 1],
          mode: useMode,
          riskAversion: aversion,
          vehicleWeightT,
          vehicleHeightM,
        })
        if (!leg.detour.edges.length || !leg.fastest.edges.length) throw new Error(`No eligible route for leg ${i + 1}`)
        if (!firstRes) firstRes = leg
        lastRes = leg
        combinedDetourEdges.push(...leg.detour.edges)
        combinedFastestEdges.push(...leg.fastest.edges)
        detourDist += leg.detour.distanceM
        detourEta += leg.detour.etaSec
        detourCost += leg.detour.weightedCost
        detourUnk += leg.detour.unknownRiskEdges
        fastDist += leg.fastest.distanceM
        fastEta += leg.fastest.etaSec
        fastCost += leg.fastest.weightedCost
        fastUnk += leg.fastest.unknownRiskEdges
      }
      if (!firstRes || !lastRes) return null
      return {
        ...firstRes,
        detour: { ...firstRes.detour, distanceM: detourDist, etaSec: detourEta, weightedCost: detourCost, unknownRiskEdges: detourUnk, edges: combinedDetourEdges },
        fastest: { ...firstRes.fastest, distanceM: fastDist, etaSec: fastEta, weightedCost: fastCost, unknownRiskEdges: fastUnk, edges: combinedFastestEdges },
        snappedDestination: lastRes.snappedDestination,
        explanation: opts?.explanation ?? firstRes.explanation,
      }
    },
    [aversion, heightM, routingMode, routingWorkerClient, weightT],
  )

  const buildConfiguredNavigator = useCallback(
    (edges: OfflineEdge[], liveFix: typeof gpsState.latestFix) => {
      routeRevRef.current += 1
      const gIdx = routingWorkerClient.getLoadedIndex()
      const nav = new TurnNavigator(edges, {
        graphIndex: gIdx,
        routeRevision: routeRevRef.current,
      })
      nav.setStepLandmarks(attachVerifiedLandmarksToSteps(nav.getSteps(), placesIndex.getAll()))
      nav.attachJunctionAndImageryMetadata(offlineJunctions, offlineImagery)
      navigatorRef.current = nav
      if (navigatingRef.current) setNavigationEdges(edges)
      setSteps([...nav.getSteps()])
      setNavProgress(
        liveFix && liveFix.quality !== 'stale' && liveFix.quality !== 'invalid' && liveFix.quality !== 'poor' && Date.now() - liveFix.timestampMs <= 20_000
          ? nav.updatePosition(
              {
                lon: liveFix.lon,
                lat: liveFix.lat,
                accuracyM: liveFix.accuracyM,
                headingDeg: liveFix.headingDeg,
                speedMps: liveFix.speedMps,
                timestampMs: liveFix.timestampMs,
                locationValid: true,
              },
              voiceRef.current,
            )
          : nav.snapshotWaitingForLocation(),
      )
      return nav
    },
    [offlineImagery, offlineJunctions, placesIndex, routingWorkerClient],
  )

  const handlePositionUpdate = useCallback(
    (lon: number, lat: number, accuracyM: number, headingDeg: number | null, speedMps: number | null, timestampMs: number) => {
      const idx = routingWorkerClient.getLoadedIndex()
      let effLon = lon
      let effLat = lat
      let effAcc = accuracyM
      let degraded = false

      if (idx) {
        const matched = matcherRef.current.matchGpsFix(idx, {
          lon,
          lat,
          accuracyM,
          headingDeg,
          speedMps,
          timestampMs,
        })
        setMatchedState(matched)
        effLon = matched.lon
        effLat = matched.lat
        effAcc = matched.uncertaintyM
        degraded = matched.mode === 'degraded_unlocalized'
      }

      if (navigatorRef.current) {
        const prog = navigatorRef.current.updatePosition(
          {
            lon: effLon,
            lat: effLat,
            accuracyM: effAcc,
            headingDeg,
            speedMps,
            timestampMs,
            locationValid: true,
            degraded,
          },
          voiceRef.current,
        )
        if (!prog) return
        setNavProgress(prog)

        // Automatic local offline rerouting upon confirmed OFF_ROUTE deviation (preserving active waypoints)
        if (prog?.offRoute && !degraded && idx && pendingManualRoute.current === null && pendingAutoReroute.current === null && Date.now() - lastRerouteAtRef.current > 6000) {
          lastRerouteAtRef.current = Date.now()
          navigatorRef.current.setExternalState('RECALCULATING')
          setNavProgress({ ...prog, sessionState: 'RECALCULATING' })
          const targetPt =
            customDestCoords ??
            { lon: hubs[destination][0], lat: hubs[destination][1] }
          const pts = [
            { lon: effLon, lat: effLat },
            ...waypointsRef.current.map((w) => ({ lon: w.lon, lat: w.lat })),
            targetPt,
          ]
          const previousNavigator = navigatorRef.current
          const generation = ++routeRequestGeneration.current
          pendingAutoReroute.current = generation
          void computeMultiLegRoute(pts)
            .then((rerouted) => {
              if (generation !== routeRequestGeneration.current || navigatorRef.current !== previousNavigator || previousNavigator?.getState() === 'STOPPED' || previousNavigator?.getState() === 'PAUSED') return
              const selectedEdges = rerouted?.[selectedRouteRef.current].edges
              if (!rerouted || !selectedEdges?.length) throw new Error('No eligible replacement route')
              buildConfiguredNavigator(selectedEdges, {
                lon: effLon,
                lat: effLat,
                accuracyM: effAcc,
                altitudeM: null,
                headingDeg,
                speedMps,
                timestampMs,
                source: 'browser_geolocation',
                quality: degraded ? 'stale' : 'good',
                warnings: [],
              })
              setOfflineRoute(rerouted)
            })
            .catch(() => {
              if (generation === routeRequestGeneration.current && navigatorRef.current === previousNavigator && previousNavigator?.getState() === 'RECALCULATING') {
                previousNavigator.setExternalState('OFF_ROUTE')
                setNavProgress(previous => previous ? { ...previous, sessionState: 'OFF_ROUTE', announcement: null } : previous)
              }
            }).finally(() => { if (pendingAutoReroute.current === generation) pendingAutoReroute.current = null })
        }
      }
    },
    [buildConfiguredNavigator, computeMultiLegRoute, customDestCoords, destination, routingWorkerClient],
  )

  const navigatingRef = useRef(navigating)
  useEffect(() => {
    navigatingRef.current = navigating
  }, [navigating])

  const handlePositionRef = useRef(handlePositionUpdate)
  useEffect(() => {
    handlePositionRef.current = handlePositionUpdate
  }, [handlePositionUpdate])

  useEffect(() => {
    let lastProcessed: number | null = null
    const apply = (st: DiagnosticState) => {
      setGpsState(st)
      if (!navigatingRef.current) return
      const fix = st.latestFix
      if (fix && st.permission !== 'denied' && fix.quality !== 'stale' && fix.quality !== 'invalid' && fix.quality !== 'poor') {
        if (lastProcessed === fix.timestampMs) return
        lastProcessed = fix.timestampMs
        handlePositionRef.current(fix.lon, fix.lat, fix.accuracyM, fix.headingDeg, fix.speedMps, fix.timestampMs)
      } else if (navigatorRef.current) {
        const nav = navigatorRef.current
        if (!['ARRIVED', 'PAUSED', 'WAITING_FOR_LOCATION', 'STOPPED'].includes(nav.getState())) nav.setExternalState('LOCATION_DEGRADED')
        setNavProgress((previous) => {
          if (!previous) return null
          if (previous.sessionState === 'ARRIVED' || previous.sessionState === 'PAUSED') return previous
          if (!previous.locationValid && previous.sessionState === 'WAITING_FOR_LOCATION') return previous
          return { ...previous, sessionState: 'LOCATION_DEGRADED', locationValid: false, announcement: null }
        })
      }
    }
    const unsub = gpsController.subscribe(apply)
    // No geolocation callback is guaranteed during an outage: expire old fixes explicitly.
    const timer = window.setInterval(() => {
      const st = gpsController.snapshot()
      if (navigatingRef.current && (st.latestFix?.quality === 'stale' || st.permission === 'denied')) apply(st)
    }, 2000)
    return () => {
      unsub()
      window.clearInterval(timer)
    }
  }, [gpsController])

  // Stop live tracking cleanly on logout or revoked location permission
  const logout = useCallback(async () => {
    routeRequestGeneration.current++
    pendingManualRoute.current = null
    navigatingRef.current = false
    navigatorRef.current?.setExternalState('STOPPED')
    setNavigating(false)
    gpsController.stop()
    setFollowLocation(false)
    clearAuthSession()
    setAuthSessionState(null)
    setRegisteredDevices([])
    setLiveTelemetry([])
    setIncidentQueue([])
    if (authSession) await logoutOperator(authSession.access_token)
  }, [authSession, gpsController])

  const login = useCallback(async (username: string, password: string) => {
    const sess = await loginOperator(username, password)
    setAuthSession(sess)
    setAuthSessionState(sess)
    return sess
  }, [])

  const offlineReadyRef = useRef(false)
  // Status poll
  useEffect(() => {
    const controller = new AbortController()
    let timer = 0
    let inFlight = false
    let generation = 0
    let activeRequest: AbortController | null = null
    const load = async () => {
      if (inFlight || controller.signal.aborted) return
      inFlight = true
      const request = new AbortController()
      activeRequest = request
      const startedGeneration = generation
      const cancel = () => request.abort()
      controller.signal.addEventListener('abort', cancel, { once: true })
      const deadline = window.setTimeout(cancel, 9000)
      const tProbe0 = performance.now()
      try {
        const state = await api('/api/v1/status', isStatus, { signal: request.signal })
        if (controller.signal.aborted || request.signal.aborted || generation !== startedGeneration) return
        const probeMs = Math.round(performance.now() - tProbe0)
        consecutiveApiFailuresRef.current = 0
        setStatus(state)
        setConnectionError('')
        const diag = diagnoseConnection({
          navigatorOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
          apiReachable: true,
          httpStatus: 200,
          geoServiceAvailable: state.edges > 0,
          probeLatencyMs: probeMs,
          consecutiveFailures: 0,
        })
        setConnectivityMode(diag.mode)
        setConnectionDiagnostic(diag)
        setPoll((v) => v + 1)
      } catch (err) {
        if (!controller.signal.aborted && generation === startedGeneration) {
          consecutiveApiFailuresRef.current += 1
          const msg = err instanceof Error ? err.message : 'API unavailable'
          const statusMatch = msg.match(/HTTP\s*(\d{3})/i)
          const httpSt = statusMatch ? Number(statusMatch[1]) : null
          const diag = diagnoseConnection({
            navigatorOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
            apiReachable: false,
            httpStatus: httpSt,
            timedOut: request.signal.aborted || /abort|timeout/i.test(msg),
            probeLatencyMs: Math.round(performance.now() - tProbe0),
            consecutiveFailures: consecutiveApiFailuresRef.current,
            offlineReady: offlineReadyRef.current,
            errorMessage: msg,
          })
          setConnectionError(msg)
          setStatus(null)
          setConnectivityMode(diag.mode)
          setConnectionDiagnostic(diag)
        }
      } finally {
        clearTimeout(deadline)
        controller.signal.removeEventListener('abort', cancel)
        inFlight = false
        activeRequest = null
        if (!controller.signal.aborted) timer = window.setTimeout(() => void load(), generation === startedGeneration ? 12_000 : 0)
      }
    }
    void load()
    const onRestoreOnline = () => {
      generation++
      activeRequest?.abort()
      clearTimeout(timer)
      void load()
    }
    const onLostConnection = () => { generation++; activeRequest?.abort() }
    window.addEventListener('offline', onLostConnection)
    window.addEventListener('online', onRestoreOnline)
    return () => {
      controller.abort()
      clearTimeout(timer)
      window.removeEventListener('online', onRestoreOnline)
      window.removeEventListener('offline', onLostConnection)
    }
  }, [])

  // Route parameters
  const scenarioAvailable = status?.scenario_available === true
  const scenarioRain = scenario && scenarioAvailable ? rain : null

  const [routeResult, setRouteResult] = useState<{ key: string; data: RouteResponse } | null>(null)
  const [routeFailure, setRouteFailure] = useState<{
    key: string
    message: string
    retryOnPoll?: boolean
  } | null>(null)
  const lastRetryPoll = useRef(0)

  const routeKey = JSON.stringify([
    origin,
    destination,
    aversion,
    routingMode,
    weightT,
    heightM,
    scenarioRain,
    geography,
    revision,
    expiry,
  ])
  const route =
    ready &&
    routeResult?.key === routeKey &&
    routeResult.data.revision >= revision &&
    Date.parse(routeResult.data.valid_until) > Date.now()
      ? routeResult.data
      : null
  const routeError = ready && routeFailure?.key === routeKey ? routeFailure.message : ''
  const calculating = ready && !route && !routeError

  useEffect(() => {
    if (!route) return
    const remaining = Math.max(0, Date.parse(route.valid_until) - Date.now())
    const timer = window.setTimeout(() => setExpiry((v) => v + 1), remaining)
    return () => clearTimeout(timer)
  }, [route])

  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    setRouteResult(null)
    setRouteFailure(null)
    const deadline = window.setTimeout(() => {
      setRouteFailure({ key: routeKey, message: 'Route calculation timed out.', retryOnPoll: true })
      controller.abort()
    }, 22_000)
    const timer = window.setTimeout(() => {
      void requestRoute(origin, destination, aversion, scenarioRain, controller.signal, {
        mode: routingMode,
        vehicle_weight_t: weightT ? Number(weightT) : null,
        vehicle_height_m: heightM ? Number(heightM) : null,
      })
        .then((data) => {
          if (controller.signal.aborted) return
          if (data.revision < revision || Date.parse(data.valid_until) <= Date.now()) {
            setRouteFailure({
              key: routeKey,
              message: 'Route data changed; retrying on next status refresh.',
              retryOnPoll: true,
            })
            return
          }
          setRouteResult({ key: routeKey, data })
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) {
            setRouteFailure({
              key: routeKey,
              message: err instanceof Error ? err.message : 'Route calculation failed',
            })
          }
        })
        .finally(() => clearTimeout(deadline))
    }, scenarioRain === null ? 100 : 400)
    return () => {
      controller.abort()
      clearTimeout(timer)
      clearTimeout(deadline)
    }
  }, [origin, destination, aversion, routingMode, weightT, heightM, scenarioRain, revision, ready, routeKey])

  useEffect(() => {
    if (lastRetryPoll.current === poll) return
    lastRetryPoll.current = poll
    if (routeFailure?.key === routeKey && routeFailure.retryOnPoll) {
      setExpiry((v) => v + 1)
    }
  }, [poll, routeFailure, routeKey])

  // Roads overlay
  const roadKey = JSON.stringify([viewport, scenarioRain, geography, revision, expiry])
  const visibleRoads =
    ready && roadResult?.key === roadKey && roadResult.data.revision >= revision ? roadResult.data : null
  const roadError = ready && roadFailure?.key === roadKey ? roadFailure.message : ''

  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    const [west, south, east, north] = viewport
    const clipped = [
      Math.max(west, -180),
      Math.max(south, -90),
      Math.min(east, 180),
      Math.min(north, 90),
    ]
    const clamped = [
      Math.max(clipped[0], 88.0),
      Math.max(clipped[1], 21.9),
      Math.min(clipped[2], 97.5),
      Math.min(clipped[3], 29.5),
    ]
    if (clamped[0] >= clamped[2] || clamped[1] >= clamped[3]) return
    const q = new URLSearchParams({
      west: String(clamped[0]),
      south: String(clamped[1]),
      east: String(clamped[2]),
      north: String(clamped[3]),
    })
    if (scenarioRain !== null) q.set('rain', String(scenarioRain))
    const timer = window.setTimeout(() => {
      void api(`/api/v1/roads?${q}`, isRoads, { signal: controller.signal })
        .then((data) => {
          if (controller.signal.aborted || data.revision < revision) return
          setRoadResult({ key: roadKey, data })
          setRoadFailure(null)
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return
          setRoadResult(null)
          setRoadFailure({ key: roadKey, message: err instanceof Error ? err.message : 'Road conditions unavailable.' })
        })
    }, 350)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [viewport, revision, ready, poll, scenarioRain, roadKey])

  // Districts, incidents, recommendations, metrics, regions
  useEffect(() => {
    const controller = new AbortController()
    void fetchRegions(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setRegions(list)
      })
      .catch(() => {})
    if (!ready) {
      setIncidents(empty)
      setDistricts([])
      return () => controller.abort()
    }
    void api('/api/v1/incidents', isFeatures, { signal: controller.signal })
      .then((d) => {
        if (!controller.signal.aborted) setIncidents(d)
      })
      .catch(() => {
        if (!controller.signal.aborted) setIncidents(empty)
      })
    void api('/api/v1/district-connectivity', isDistricts, { signal: controller.signal })
      .then((d) => {
        if (!controller.signal.aborted) setDistricts(d)
      })
      .catch(() => {
        if (!controller.signal.aborted) setDistricts([])
      })
    void fetchRecommendations(controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) setRecommendations(d)
      })
      .catch(() => {})
    void fetchSystemMetrics(controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) setMetrics(d)
      })
      .catch(() => {})
    void fetchHistoricalLandslides(controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) setHistorical(d)
      })
      .catch(() => {})
    void fetchDistrictBoundaries(controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) setDistrictBoundaries(d)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [ready, revision, geography, expiry, poll])

  // Offline download jobs & installed packs
  const [storedPacks, setStoredPacks] = useState<StoredRegionPackMeta[]>([])
  const [loadedRegion, setLoadedRegion] = useState<string | null>(null)
  const [downloadJobs, setDownloadJobs] = useState<DownloadJobState[]>(() => offlineDownloadManager.getJobs())
  const [readiness, setReadiness] = useState<OfflineReadinessReport | null>(null)
  const [offlineRoute, setOfflineRoute] = useState<OfflineRouteResult | null>(null)
  const [offlineRouteError, setOfflineRouteError] = useState<string | null>(null)
  offlineReadyRef.current = Boolean(loadedRegion && readiness?.mapsInstalled && readiness.routingAvailable && readiness.placesInstalled && readiness.serviceWorkerReady && readiness.installedRegions.some(m => m.region === loadedRegion))

  const refreshPacks = useCallback(async () => {
    const list = await listStoredRegionPacks().catch(() => [])
    setStoredPacks(list)
    return list
  }, [])

  const activatePack = useCallback(
    async (regionId: string) => {
      const stored = await loadRegionPack(regionId)
      if (!stored) return
      await routingWorkerClient.loadPack(stored.graph)
      setLoadedRegion(stored.region)
      matcherRef.current.reset()
      await refreshPlacesIndex()
    },
    [refreshPlacesIndex, routingWorkerClient],
  )

  const checkReadiness = useCallback(async () => {
    const report = await runOfflineReadinessCheck(
      status ? { generation: status.geography_generation, weather_at: status.weather_at } : null,
    )
    setReadiness(report)
    return report
  }, [status])

  const removePack = useCallback(
    async (regionId: string) => {
      await deleteRegionPack(regionId)
      const remaining = await refreshPacks()
      if (loadedRegion === regionId) {
        if (remaining.length > 0) {
          await activatePack(remaining[0].region)
        } else {
          setLoadedRegion(null)
        }
      }
      await refreshPlacesIndex()
      void checkReadiness()
    },
    [activatePack, checkReadiness, loadedRegion, refreshPacks, refreshPlacesIndex],
  )

  useEffect(() => {
    const activated = new Set<string>()
    let lastProvPhase = provisioningCoordinator.getState().phase
    void refreshPacks()
      .then((list) => {
        if (list.length > 0) {
          const preferred = list.find((p) => p.region === 'ner-all') ?? list[0]
          return activatePack(preferred.region)
        }
        return undefined
      })
      .then(() => refreshPlacesIndex())
      .then(() => checkReadiness())
    const unsubProv = provisioningCoordinator.subscribe((st) => {
      if (st.phase !== lastProvPhase && (st.phase === 'READY' || st.phase === 'PARTIALLY_READY')) {
        lastProvPhase = st.phase
        void refreshPacks()
          .then(() => refreshPlacesIndex())
          .then(() => activatePack(st.selection.region).catch(() => {}))
          .then(() => checkReadiness())
      } else {
        lastProvPhase = st.phase
      }
    })
    const unsubDl = offlineDownloadManager.subscribe(() => {
      const jobs = offlineDownloadManager.getJobs()
      setDownloadJobs(jobs)
      for (const completed of jobs.filter((j) => j.status === 'completed')) {
        const key = `${completed.region}:${completed.doneTiles}:${completed.downloadedBytes}`
        if (!activated.has(key)) {
          activated.add(key)
          void refreshPacks()
            .then(() => activatePack(completed.region))
            .then(() => refreshPlacesIndex())
            .then(() => checkReadiness())
        }
      }
    })
    return () => {
      unsubProv()
      unsubDl()
    }
  }, [activatePack, checkReadiness, refreshPacks, refreshPlacesIndex])

  const activeRouteEdges = useMemo<OfflineEdge[]>(() => {
    if (navigating && navigationEdges.length) return navigationEdges
    if (offlineRoute && offlineRoute.detour.edges.length > 0) {
      return selectedRouteKey === 'fastest' ? offlineRoute.fastest.edges : offlineRoute.detour.edges
    }
    if (route) {
      const sel = selectedRouteKey === 'fastest' ? route.fastest : route.detour
      return geojsonFeaturesToOfflineEdges(sel.geojson.features)
    }
    return []
  }, [offlineRoute, route, selectedRouteKey, navigating, navigationEdges])

  // Sync offline junctions & licensed imagery when backend connectivity is available
  useEffect(() => {
    if (connectivityMode !== 'ONLINE') return
    const controller = new AbortController()
    const refresh = () => void syncOfflineJunctionsAndImagery(controller.signal).then(({ junctions, imagery }) => {
      if (controller.signal.aborted) return
      setOfflineJunctions(junctions)
      setJunctionStatus(junctionCacheStatus())
      setOfflineImagery(imagery)
    })
    refresh()
    const timer = window.setInterval(refresh, 15 * 60_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [connectivityMode])

  // Keep planned steps prepared on any route ready state so Complete Journey Preview works without live GPS
  useEffect(() => {
    if (activeRouteEdges.length === 0) {
      if (!navigating) {
        setSteps([])
        setPreviewActive(false)
        setPreviewPlaying(false)
      }
      return
    }
    if (!navigating) {
      buildConfiguredNavigator(activeRouteEdges, null)
    }
  }, [activeRouteEdges, buildConfiguredNavigator, navigating])

  // A new route must not inherit the cursor from the old geometry.
  useEffect(() => {
    setPreviewCursor(0)
    setPreviewPlaying(false)
  }, [activeRouteEdges])

  // Automated isolated accelerated preview, using elapsed wall time rather than tick count.
  useEffect(() => {
    if (!previewActive || !previewPlaying || steps.length <= 1) return
    let previous = performance.now()
    const timer = window.setInterval(() => {
      const now = performance.now()
      const delta = Math.max(0, now - previous) * previewSpeed / 1800
      previous = now
      setPreviewCursor((prev) => Math.min(steps.length - 1, prev + delta))
    }, 100)
    return () => window.clearInterval(timer)
  }, [previewActive, previewPlaying, previewSpeed, steps.length])

  useEffect(() => {
    if (previewPlaying && previewStepIndex >= steps.length - 1) setPreviewPlaying(false)
  }, [previewPlaying, previewStepIndex, steps.length])

  const weatherRequestRef = useRef<AbortController | null>(null)
  const refreshCorridorWeather = useCallback(
    async (force = false) => {
      weatherRequestRef.current?.abort()
      const controller = new AbortController()
      weatherRequestRef.current = controller
      if (activeRouteEdges.length === 0 && !gpsState.latestFix) {
        setCorridorWeather(null)
        setWeatherLoading(false)
        return
      }
      setWeatherLoading(true)
      try {
        const checkpoints: Array<{ label: string; lon: number; lat: number; eta_offset_sec: number }> = []
        if (activeRouteEdges.length > 0) {
          const current = navigating && navProgress?.locationValid && !navProgress.offRoute ? navProgress : null
          checkpoints.push(...remainingWeatherCheckpoints(activeRouteEdges,current?{edgeIndex:current.currentEdgeIndex??0,fraction:current.lastEdgeT??0,arrived:current.arrived}:null,origin,customDestLabel??destination))
        } else if (gpsState.latestFix) {
          checkpoints.push({ label: 'Current Location', lon: gpsState.latestFix.lon, lat: gpsState.latestFix.lat, eta_offset_sec: 0 })
        }
        const res = await fetchCorridorWeather(checkpoints, {
          online: connectivityMode === 'ONLINE',
          forceRefresh: force,
          signal: controller.signal,
        })
        if (!controller.signal.aborted) setCorridorWeather(res)
      } finally {
        if (!controller.signal.aborted) setWeatherLoading(false)
      }
    },
    [activeRouteEdges, connectivityMode, customDestLabel, destination, gpsState.latestFix, origin, navigating, navProgress],
  )

  // Refresh corridor weather automatically on route change or reconnect without restarting journey
  const weatherRefreshThrottleRef = useRef(0)
  const lastWeatherRouteRef = useRef<OfflineEdge[] | null>(null)
  const lastWeatherModeRef = useRef<OperatingConnectivityMode | null>(null)
  useEffect(() => {
    const now = Date.now()
    const contextChanged = lastWeatherRouteRef.current !== activeRouteEdges || lastWeatherModeRef.current !== connectivityMode
    if (!contextChanged && now - weatherRefreshThrottleRef.current < 15_000) {
      return
    }
    lastWeatherRouteRef.current = activeRouteEdges
    lastWeatherModeRef.current = connectivityMode
    weatherRefreshThrottleRef.current = now
    if (contextChanged) setCorridorWeather(null)
    void refreshCorridorWeather(false)
  }, [activeRouteEdges, connectivityMode, origin, destination, refreshCorridorWeather])
  const latestWeatherRefresh = useRef(refreshCorridorWeather)
  latestWeatherRefresh.current = refreshCorridorWeather
  useEffect(() => {
    const timer = window.setInterval(() => { void latestWeatherRefresh.current(false) }, (connectivityMode === 'ONLINE' ? 15 : 1) * 60_000)
    return () => window.clearInterval(timer)
  }, [connectivityMode])
  useEffect(() => () => weatherRequestRef.current?.abort(), [])

  const openPreview = useCallback(
    (startIndex = 0) => {
      if (steps.length === 0) return
      setPreviewStepIndex(Math.max(0, Math.min(steps.length - 1, startIndex)))
      setPreviewPlaying(false)
      setPreviewActive(true)
    },
    [steps.length],
  )

  const closePreview = useCallback(() => {
    setPreviewActive(false)
    setPreviewPlaying(false)
  }, [])

  const stepPreview = useCallback(
    (delta: number) => {
      if (steps.length === 0) return
      setPreviewPlaying(false)
      setPreviewActive(true)
      setPreviewStepIndex((prev) => Math.max(0, Math.min(steps.length - 1, prev + delta)))
    },
    [steps.length],
  )

  const recenterNavigationCamera = useCallback(() => {
    setFollowLocation(true)
    setCameraMode('heading_up')
  }, [])

  const computeActiveOfflineRoute = useCallback(
    async (fromHub = origin, toHub = destination) => {
      if (navigatingRef.current) { setOfflineRouteError('Stop live navigation before replacing the planned route.'); return }
      const generation = ++routeRequestGeneration.current
      setOfflineRouteError(null)
      if (!loadedRegion) { setOfflineRouteError('No offline region package loaded. Download and load an offline map first.'); return }
      const o = hubs[fromHub], d = hubs[toHub]
      pendingManualRoute.current = generation
      try {
        const res = await computeMultiLegRoute([{lon:o[0],lat:o[1]},{lon:d[0],lat:d[1]}])
        if (generation !== routeRequestGeneration.current) return
        if (!res?.[selectedRouteRef.current].edges.length) throw new Error('No eligible route found')
        buildConfiguredNavigator(res[selectedRouteRef.current].edges, null)
        setOriginState(fromHub); setDestinationState(toHub)
        setCustomDestCoords(null); setCustomDestLabel(null); setActiveStopLabel(null); setWaypoints([]); waypointsRef.current=[]
        setOfflineRoute(res)
      } catch (err) {
        if (generation === routeRequestGeneration.current) setOfflineRouteError(err instanceof Error ? err.message : 'Offline route failed')
      } finally { if (pendingManualRoute.current === generation) pendingManualRoute.current = null }
    },
    [buildConfiguredNavigator, computeMultiLegRoute, destination, loadedRegion, origin],
  )

  const routeToCoordinates = useCallback(
    async (targetPos: { lon: number; lat: number }, label: string, modeOverride?: RoutingMode, confirmed = false) => {
      if (navigatingRef.current && !confirmed) {
        setPendingRouteReplace({ kind: 'navigate', label, lon: targetPos.lon, lat: targetPos.lat, mode: modeOverride })
        return
      }
      const generation = ++routeRequestGeneration.current
      const fix = gpsController.snapshot().latestFix
      const startPos = fix && !['stale','invalid','poor'].includes(fix.quality) && Date.now()-fix.timestampMs <= 20000
        ? {lon:fix.lon,lat:fix.lat} : {lon:hubs[origin][0],lat:hubs[origin][1]}
      const useMode = modeOverride ?? routingMode
      setOfflineRouteError(null)
      if (!loadedRegion) { setOfflineRouteError('Install a routing package before routing to this facility.'); navigate('directions'); return }
      pendingManualRoute.current = generation
      try {
        const res=await computeMultiLegRoute([startPos,targetPos],{mode:useMode})
        if (generation !== routeRequestGeneration.current) return
        if (!res?.[selectedRouteRef.current].edges.length) throw new Error('No eligible route found')
        buildConfiguredNavigator(res[selectedRouteRef.current].edges, navigatingRef.current ? gpsController.snapshot().latestFix : null)
        setCustomDestCoords(targetPos); setCustomDestLabel(label); setActiveStopLabel(null); setWaypoints([]); waypointsRef.current=[]
        setRoutingModeState(useMode); setOfflineRoute(res); navigate('directions')
      } catch (err) { if (generation === routeRequestGeneration.current) setOfflineRouteError(err instanceof Error ? err.message : 'Facility route unavailable') } finally { if (pendingManualRoute.current === generation) pendingManualRoute.current = null }
    },
    [buildConfiguredNavigator, computeMultiLegRoute, gpsController, loadedRegion, navigate, origin, routingMode],
  )

  const addStopToCoordinates = useCallback(
    async (stopPos: { lon: number; lat: number }, label: string, confirmed = false) => {
      if (navigatingRef.current && !confirmed) {
        setPendingRouteReplace({kind:'add_stop',label,lon:stopPos.lon,lat:stopPos.lat}); return
      }
      const generation = ++routeRequestGeneration.current
      const fix = gpsController.snapshot().latestFix
      const startPos = fix && !['stale','invalid','poor'].includes(fix.quality) && Date.now()-fix.timestampMs <= 20000
        ? {lon:fix.lon,lat:fix.lat} : {lon:hubs[origin][0],lat:hubs[origin][1]}
      const finalDestPos = customDestCoords ?? {lon:hubs[destination][0],lat:hubs[destination][1]}
      const finalDestLabel = customDestLabel ?? destination
      const nextWaypoints: RouteWaypoint[] = [...waypointsRef.current,{id:`wp-${Date.now()}-${generation}`,label,lon:stopPos.lon,lat:stopPos.lat}]
      setOfflineRouteError(null)
      if (!loadedRegion) { setOfflineRouteError('Install a routing package before adding a stop. Original journey preserved.'); return }
      pendingManualRoute.current = generation
      try {
        const pts=[startPos,...nextWaypoints.map(w=>({lon:w.lon,lat:w.lat})),finalDestPos]
        const combined=await computeMultiLegRoute(pts,{explanation:`Added intermediate stop ${label} on route to ${finalDestLabel}.`})
        if (generation !== routeRequestGeneration.current) return
        if (!combined?.[selectedRouteRef.current].edges.length) throw new Error('No eligible itinerary through this stop')
        buildConfiguredNavigator(combined[selectedRouteRef.current].edges,navigatingRef.current ? gpsController.snapshot().latestFix : null)
        setWaypoints(nextWaypoints); waypointsRef.current=nextWaypoints; setActiveStopLabel(label)
        setOfflineRoute(combined); navigate('directions')
      } catch (err) { if (generation === routeRequestGeneration.current) setOfflineRouteError(`${err instanceof Error ? err.message : 'Waypoint routing unavailable'}. Original journey preserved.`) } finally { if (pendingManualRoute.current === generation) pendingManualRoute.current = null }
    },
    [buildConfiguredNavigator, computeMultiLegRoute, customDestCoords, customDestLabel, destination, gpsController, loadedRegion, navigate, origin],
  )

  const confirmPendingRouteReplace = useCallback(async () => {
    const req = pendingRouteReplace
    setPendingRouteReplace(null)
    if (!req) return
    if (req.kind === 'add_stop') {
      await addStopToCoordinates({ lon: req.lon, lat: req.lat }, req.label, true)
    } else {
      await routeToCoordinates({ lon: req.lon, lat: req.lat }, req.label, req.mode, true)
    }
  }, [addStopToCoordinates, pendingRouteReplace, routeToCoordinates])

  const cancelPendingRouteReplace = useCallback(() => {
    routeRequestGeneration.current++
    pendingManualRoute.current = null
    setPendingRouteReplace(null)
  }, [])

  // Re-build consolidated turn instructions cleanly; NEVER claim Active Guidance when No Fix
  const startNavigation = useCallback(() => {
    if (activeRouteEdges.length === 0) return
    routeRequestGeneration.current++
    pendingManualRoute.current = null
    setPreviewActive(false)
    setPreviewPlaying(false)
    setNavigationPaused(false)
    navigatingRef.current = true
    setNavigating(true)
    setFollowLocation(true)
    setCameraMode((prev) => (prev === 'overview' || prev === 'free' ? 'heading_up' : prev))
    const edges =
      offlineRoute && offlineRoute.detour.edges.length > 0
        ? (selectedRouteKey === 'fastest' ? offlineRoute.fastest.edges : offlineRoute.detour.edges)
        : activeRouteEdges

    if (edges.length > 0) {
      buildConfiguredNavigator(edges, gpsController.snapshot().latestFix)
      // The explicit Start live button is the permission-triggering user action.
      gpsController.start()
    }
  }, [activeRouteEdges, buildConfiguredNavigator, gpsController, offlineRoute, selectedRouteKey])

  const pauseNavigation = useCallback(() => {
    navigatorRef.current?.pause()
    setNavigationPaused(true)
  }, [])

  const resumeNavigation = useCallback(() => {
    navigatorRef.current?.resume()
    setNavigationPaused(false)
  }, [])

  const confirmLandmark = useCallback((stepId: string) => {
    if (!navigatorRef.current) return
    navigatorRef.current.confirmLandmarkPassed(stepId)
    setSteps([...navigatorRef.current.getSteps()])
  }, [])

  const injectControlledPositionFix = useCallback(
    (rawFix: { lon: number; lat: number; accuracyM: number; headingDeg?: number | null; speedMps?: number | null; timestampMs?: number }) => {
      const ts = rawFix.timestampMs ?? Date.now()
      gpsController.ingestRawPosition(
        {
          lon: rawFix.lon,
          lat: rawFix.lat,
          accuracyM: rawFix.accuracyM,
          headingDeg: rawFix.headingDeg ?? null,
          speedMps: rawFix.speedMps ?? null,
          timestampMs: ts,
          source: 'simulated_test',
        },
        ts,
      )
    },
    [gpsController],
  )

  const stopNavigation = useCallback(() => {
    routeRequestGeneration.current++
    pendingManualRoute.current = null
    navigatingRef.current = false
    navigatorRef.current?.setExternalState('STOPPED')
    setFollowLocation(false)
    setNavigating(false)
    setTunnelTestActive(false)
  }, [])

  const stepTunnelDeadReckoning = useCallback(() => {
    const idx = routingWorkerClient.getLoadedIndex()
    if (!idx) return
    setTunnelTestActive(true)
    const stepped = matcherRef.current.stepDeadReckoning(idx, Date.now() + 10_000)
    if (stepped) {
      setMatchedState(stepped)
      if (navigatorRef.current) {
        setNavProgress(
          navigatorRef.current.updatePosition(
            { lon: stepped.lon, lat: stepped.lat, accuracyM: stepped.uncertaintyM, locationValid: true, degraded: stepped.mode === 'degraded_unlocalized' },
            voiceRef.current,
          ),
        )
      }
    }
  }, [routingWorkerClient])

  const refreshLiveTelemetry = useCallback(async () => {
    if (!authSession) {
      setRegisteredDevices([])
      setLiveTelemetry([])
      return
    }
    const [devs, recs] = await Promise.all([
      fetchRegisteredDevices(authSession.access_token).catch(() => []),
      fetchLiveTelemetry(authSession.access_token).catch(() => []),
    ])
    if (getAuthSession()?.access_token !== authSession.access_token) return
    setRegisteredDevices(devs)
    setLiveTelemetry(recs)
  }, [authSession])

  const refreshIncidentQueue = useCallback(async () => {
    if (!authSession) {
      setIncidentQueue([])
      return
    }
    try {
      const q = await fetchIncidentQueue(authSession.access_token)
      if (getAuthSession()?.access_token === authSession.access_token) setIncidentQueue(q)
    } catch (error) {
      if (getAuthSession()?.access_token !== authSession.access_token) return
      // A network outage or server failure is not evidence that the session expired.
      if (error instanceof Error && error.message === 'HTTP 401') {
        clearAuthSession()
        setAuthSessionState(null)
        setIncidentQueue([])
      }
    }
  }, [authSession])

  useEffect(() => {
    setRegisteredDevices([]); setLiveTelemetry([]); setIncidentQueue([])
  }, [authSession?.access_token])
  useEffect(() => {
    if (!authSession || connectivityMode !== 'ONLINE') return
    if (['Administrator', 'Dispatcher', 'Analyst', 'Driver', 'Field Engineer'].includes(authSession.role)) void refreshLiveTelemetry()
    if (['Administrator', 'Dispatcher', 'Analyst', 'Reviewer'].includes(authSession.role)) void refreshIncidentQueue()
  }, [authSession, connectivityMode, poll, refreshLiveTelemetry, refreshIncidentQueue])

  const gpsTrack = gpsController.getTrack()

  const value: AppContextValue = {
    view,
    navigate,
    online,
    connectivityMode,
    connectionDiagnostic,
    browserCaps,
    status,
    connectionError,
    revision,
    geography,
    ready,
    viewport,
    setViewport,
    visibleRoads,
    roadError,
    incidents,
    historical,
    districtBoundaries,
    districts,
    recommendations,
    metrics,
    layers,
    setLayers,
    serviceLayers,
    serviceLayerScope,
    setServiceLayerScope,
    toggleServiceLayer,
    activateServiceOverlay,
    hideAllServiceLayers,
    restorePreviousServiceLayers,
    canRestoreServiceLayers,
    selectedMapFacility,
    setSelectedMapFacility,
    assistantHighlights,
    setAssistantHighlights,
    swRevision,
    swUpdateAvailable,
    applySwUpdate,
    aiReadiness,
    refreshAiReadiness,
    installOfflineAiAssistant,
    cameraMode,
    setCameraMode,
    recenterNavigationCamera,
    terrain,
    setTerrain,
    terrainActive,
    setTerrainActive,
    cameraStateRef,
    corridorWeather,
    weatherLoading,
    refreshCorridorWeather,
    offlineJunctions,
    junctionStatus,
    offlineImagery,
    origin,
    setOrigin,
    destination,
    setDestination,
    aversion,
    setAversion,
    routingMode,
    setRoutingMode,
    selectedRouteKey,
    setSelectedRouteKey,
    weightT,
    setWeightT,
    heightM,
    setHeightM,
    scenario,
    setScenario,
    rain,
    setRain,
    scenarioRain,
    route,
    routeError,
    calculating,
    offlineRoute,
    offlineRouteError,
    computeActiveOfflineRoute,
    activeRouteEdges,
    customDestLabel,
    activeStopLabel,
    waypoints,
    pendingRouteReplace,
    confirmPendingRouteReplace,
    cancelPendingRouteReplace,
    routeToCoordinates,
    addStopToCoordinates,
    focusedPlace,
    focusPlaceOnMap,
    previewActive,
    previewStepIndex,
    previewCursor,
    previewPlaying,
    previewSpeed,
    openPreview,
    closePreview,
    stepPreview,
    setPreviewStepIndex,
    setPreviewPlaying,
    setPreviewSpeed,
    navigating,
    navigationPaused,
    startNavigation,
    pauseNavigation,
    resumeNavigation,
    stopNavigation,
    steps,
    navProgress,
    matchedState,
    voiceEnabled,
    setVoiceEnabled,
    tunnelTestActive,
    stepTunnelDeadReckoning,
    confirmLandmark,
    injectControlledPositionFix,
    placesIndex,
    placesStatus,
    placesError,
    refreshPlacesIndex,
    repairPlacesDatabase,
    emergencyDirectory,
    regions,
    storedPacks,
    loadedRegion,
    downloadJobs,
    activatePack,
    removePack,
    refreshPacks,
    readiness,
    checkReadiness,
    routingWorkerClient,
    gpsController,
    gpsState,
    gpsTrack,
    followLocation,
    setFollowLocation,
    satelliteSnapshot,
    setSatelliteSnapshot,
    fleet,
    authSession,
    login,
    logout,
    registeredDevices,
    liveTelemetry,
    refreshLiveTelemetry,
    incidentQueue,
    refreshIncidentQueue,
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) {
    throw new Error('useAppContext must be used inside AppProvider')
  }
  return ctx
}

export function usePendingOutboxCount(): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let active = true
    const readCount = () => {
      void db.reports
        .where('state')
        .equals('pending')
        .count()
        .then((n) => {
          if (active) setCount(n)
        })
        .catch(() => {})
    }
    readCount()
    const timer = window.setInterval(readCount, 4000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])
  return count
}
