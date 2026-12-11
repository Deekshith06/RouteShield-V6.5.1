import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Download,
  LocateFixed,
  Pause,
  Play,
  Radio,
  Satellite,
  Search,
  Square,
  Truck,
  Upload,
} from 'lucide-react'
import { Marker } from 'react-map-gl/maplibre'
import { useAppContext } from '../AppContext'
import { exportTrackAsGpx } from '../gpsDiagnostics'
import { OperationsMap } from '../MapCanvas'
import {
  CONSTELLATION_COLORS,
  CONSTELLATION_LABELS,
  parseAndroidCompanionDiagnosticJson,
  UNAVAILABLE_BROWSER_SNAPSHOT,
} from '../satelliteDiagnostics'
import { Button, cn, MapBoundary, StatusTag } from '../ui'
import { SatelliteSkyPlot } from './SatelliteSkyPlot'

function formatDurationMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0) return `${h}h ${m}m ${s}s`
  return `${m}m ${s}s`
}

export function LocationAndTrackingView({ initialTab = 'tracking' }: { initialTab?: 'tracking' | 'satellites' }) {
  const {
    gpsController,
    gpsState,
    gpsTrack,
    followLocation,
    setFollowLocation,
    satelliteSnapshot,
    setSatelliteSnapshot,
    fleet,
    authSession,
    registeredDevices,
    liveTelemetry,
    refreshLiveTelemetry,
    navigate,
    online,
    visibleRoads,
    route,
    incidents,
    districtBoundaries,
    layers,
    terrain,
    setTerrainActive,
    setViewport,
    status,
    selectedRouteKey,
    cameraStateRef,
  } = useAppContext()

  const [tab, setTab] = useState<'tracking' | 'satellites' | 'fleet'>(initialTab)
  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])
  const [techDetailsOpen, setTechDetailsOpen] = useState(false)
  const [vehicleSearch, setVehicleSearch] = useState('')
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [checkingSat, setCheckingSat] = useState(false)

  const handleExportGpx = () => {
    const gpx = exportTrackAsGpx(gpsTrack, 'RouteShield-NER Track')
    const blob = new Blob([gpx], { type: 'application/gpx+xml' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `routeshield-track-${Date.now()}.gpx`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleExportJson = () => {
    const payload = gpsController.exportDiagnosticsJson()
    const blob = new Blob([payload], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `routeshield-diagnostics-${Date.now()}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleImportAndroidDiagnostics = async (e: ChangeEvent<HTMLInputElement>) => {
    setImportError(null)
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const snap = parseAndroidCompanionDiagnosticJson(text)
      setSatelliteSnapshot(snap)
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to read companion file')
    }
  }

  const handleCheckSatelliteStatus = async () => {
    setCheckingSat(true)
    setImportError(null)
    try {
      if (authSession && online) {
        await refreshLiveTelemetry()
      }
      if (satelliteSnapshot.source === 'unavailable_browser') {
        setSatelliteSnapshot({ ...UNAVAILABLE_BROWSER_SNAPSHOT })
      }
    } finally {
      setCheckingSat(false)
    }
  }

  const simpleLocationStatus = useMemo(() => {
    if (gpsState.permission === 'denied') return { label: 'Permission denied', tone: 'danger' as const }
    if (gpsState.permission === 'unsupported') return { label: 'Location unavailable', tone: 'danger' as const }
    if (gpsState.watching && !gpsState.latestFix) return { label: 'Acquiring location', tone: 'warning' as const }
    if (!gpsState.latestFix) return { label: 'Idle (not tracking)', tone: 'neutral' as const }
    if (gpsState.latestFix.quality === 'stale') return { label: 'Stale location', tone: 'warning' as const }
    if (gpsState.latestFix.quality === 'poor') return { label: 'Weak accuracy', tone: 'warning' as const }
    return { label: 'Current location', tone: 'safe' as const }
  }, [gpsState])

  const combinedVehicles = useMemo(() => {
    const q = vehicleSearch.trim().toLowerCase()
    const items: Array<{
      id: string
      code: string
      kind: 'Live device' | 'Simulated vehicle'
      status: string
      cargo: string
      speedMps: number | null
      lat: number
      lon: number
      updatedAt: string
      stale: boolean
    }> = []

    if (authSession) {
      for (const dev of registeredDevices) {
        const rec = liveTelemetry.find((r) => r.device_id === dev.device_id)
        const updated = rec?.received_at ?? dev.last_recorded_at ?? ''
        const ageMs = updated ? Date.now() - Date.parse(updated) : Infinity
        const stale = !Number.isFinite(ageMs) || ageMs > 90_000
        items.push({
          id: `dev:${dev.device_id}`,
          code: dev.vehicle_code || dev.device_id,
          kind: 'Live device',
          status: dev.status !== 'active' ? dev.status : stale ? 'Stale' : 'Active',
          cargo: rec?.cargo ?? 'Enrolled device',
          speedMps: rec?.speed_mps ?? null,
          lat: rec?.lat ?? NaN,
          lon: rec?.lon ?? NaN,
          updatedAt: updated || 'Never reported',
          stale,
        })
      }
    }

    for (const v of fleet.frame?.vehicles ?? []) {
      const disconnected = fleet.status !== 'live'
      items.push({
        id: v.id,
        code: v.code,
        kind: 'Simulated vehicle',
        status: disconnected ? 'Disconnected' : v.status,
        cargo: v.cargo,
        speedMps: null,
        lat: v.position.lat,
        lon: v.position.lon,
        updatedAt: 'WebSocket simulation',
        stale: disconnected,
      })
    }

    return items.filter(
      (i) => !q || i.code.toLowerCase().includes(q) || i.cargo.toLowerCase().includes(q) || i.kind.toLowerCase().includes(q),
    )
  }, [authSession, fleet.frame?.vehicles, fleet.status, liveTelemetry, registeredDevices, vehicleSearch])

  const selectedVehicle =
    combinedVehicles.find((v) => v.id === selectedVehicleId) ?? combinedVehicles[0] ?? null

  const fastestGeo = route?.fastest.geojson ?? { type: 'FeatureCollection', features: [] }
  const detourGeo = route?.detour.geojson ?? { type: 'FeatureCollection', features: [] }
  const avoidedGeo = route?.avoided ?? { type: 'FeatureCollection', features: [] }
  const roadsGeo = visibleRoads?.roads ?? { type: 'FeatureCollection', features: [] }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--background)]">
      {/* Sub-Navigation Instrument Strip */}
      <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3 md:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight">
              {tab === 'satellites' ? 'Satellite status' : tab === 'fleet' ? 'Fleet tracking' : 'Live tracking'}
            </h1>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Personal GPX/JSON tracking, fleet telemetry separation, and native Android GNSS diagnostics
            </p>
          </div>
          <div role="tablist" aria-label="Tracking sections" className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-0.5">
            {([
              ['tracking', 'Personal tracking', Activity],
              ['satellites', 'Satellite status', Satellite],
              ['fleet', 'Authorized fleet', Radio],
            ] as const).map(([id, label, Icon]) => (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={tab === id}
                onClick={() => {
                  setTab(id)
                  if (id === 'tracking' || id === 'satellites') navigate(id)
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-[13px] font-medium',
                  tab === id
                    ? 'bg-[var(--surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                <Icon size={14} />
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* PERSONAL LIVE TRACKING (Map-First Split Workspace) */}
      {tab === 'tracking' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12 overflow-y-auto lg:overflow-hidden">
          <div className="relative min-h-[280px] lg:col-span-7 border-b lg:border-b-0 lg:border-r border-[var(--border)]">
            <MapBoundary
              fallback={
                <div className="flex h-full items-center justify-center p-6 text-[13px] text-[var(--text-secondary)]">
                  Track map unavailable in this context.
                </div>
              }
            >
              <OperationsMap
                roads={roadsGeo}
                fastest={fastestGeo}
                detour={detourGeo}
                avoided={avoidedGeo}
                incidents={incidents}
                districtBoundaries={districtBoundaries}
                showLayers={layers}
                terrain={terrain}
                riskAlert={status?.risk_alert ?? 0.7}
                selectedRouteKey={selectedRouteKey}
                userFix={gpsState.latestFix}
                recordedTrack={gpsTrack}
                autoFitRoute={!gpsState.latestFix}
                cameraStateRef={cameraStateRef}
                onTerrainActive={setTerrainActive}
                onViewport={setViewport}
              />
            </MapBoundary>
            <div className="pointer-events-none absolute left-3 top-3 z-10 rounded border border-[var(--border)] bg-[var(--surface-translucent)] px-2.5 py-1 text-[12px]">
              <span className="font-medium text-[var(--text-primary)]">Recorded GPS trace</span>
              <span className="ml-2 text-[var(--text-secondary)] tabular-nums">
                {gpsState.trackLength} filtered points
              </span>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[var(--surface)] p-4 md:p-6 overflow-y-auto space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
              <div className="flex items-center gap-2">
                <LocateFixed size={17} className="text-[var(--location-selected)]" />
                <h2 className="text-[16px] font-semibold">My location &amp; track recorder</h2>
              </div>
              <StatusTag tone={simpleLocationStatus.tone}>{simpleLocationStatus.label}</StatusTag>
            </div>

            <div className="flex flex-wrap gap-2">
              {!gpsState.watching && !gpsState.paused && (
                <Button variant="primary" onClick={() => gpsController.start()}>
                  <Play size={15} /> Start tracking
                </Button>
              )}
              {gpsState.watching && (
                <Button variant="outline" onClick={() => gpsController.pause()}>
                  <Pause size={15} /> Pause
                </Button>
              )}
              {gpsState.paused && (
                <Button variant="primary" onClick={() => gpsController.resume()}>
                  <Play size={15} /> Resume
                </Button>
              )}
              {(gpsState.watching || gpsState.paused) && (
                <Button variant="danger" onClick={() => gpsController.stop()}>
                  <Square size={14} /> Stop
                </Button>
              )}
              <Button
                variant={followLocation ? 'secondary' : 'outline'}
                aria-pressed={followLocation}
                onClick={() => setFollowLocation(!followLocation)}
              >
                <LocateFixed size={15} /> {followLocation ? 'Following' : 'Follow location'}
              </Button>
              <Button variant="outline" onClick={handleExportGpx} disabled={gpsTrack.length === 0}>
                <Download size={15} /> Export GPX
              </Button>
              <Button variant="outline" onClick={handleExportJson}>
                <Download size={15} /> Export JSON
              </Button>
            </div>

            {/* Tabular Hairline Telemetry Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] tabular-nums">
              <div className="p-3">
                <div className="text-[11px] text-[var(--text-secondary)]">Distance travelled</div>
                <div className="mt-0.5 text-[16px] font-semibold">
                  {gpsState.distanceTravelledM >= 1000
                    ? `${(gpsState.distanceTravelledM / 1000).toFixed(2)} km`
                    : `${Math.round(gpsState.distanceTravelledM)} m`}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-[var(--text-secondary)]">Elapsed time</div>
                <div className="mt-0.5 text-[16px] font-semibold">{formatDurationMs(gpsState.elapsedMs)}</div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-[var(--text-secondary)]">Speed</div>
                <div className="mt-0.5 text-[16px] font-semibold">
                  {gpsState.latestFix?.speedMps !== null && gpsState.latestFix?.speedMps !== undefined
                    ? `${(gpsState.latestFix.speedMps * 3.6).toFixed(1)} km/h`
                    : 'Unavailable'}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[11px] text-[var(--text-secondary)]">Filtered / raw</div>
                <div className="mt-0.5 text-[16px] font-semibold">
                  {gpsState.trackLength} / {gpsState.rawObservationCount}
                </div>
              </div>
            </div>

            {gpsState.lastError && (
              <div
                role="alert"
                className="rounded border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-2.5 text-[12px] text-[var(--status-danger)]"
              >
                {gpsState.lastError}
              </div>
            )}

            {/* Expandable Technical Details */}
            <div className="border-t border-[var(--border)] pt-3">
              <button
                type="button"
                onClick={() => setTechDetailsOpen((o) => !o)}
                aria-expanded={techDetailsOpen}
                className="flex w-full items-center justify-between text-[13px] font-medium text-[var(--text-primary)]"
              >
                <span>Technical location details</span>
                {techDetailsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {techDetailsOpen && (
                <dl className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-2.5 rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[12px] tabular-nums">
                  <div>
                    <dt className="text-[var(--text-secondary)]">Latitude</dt>
                    <dd className="font-mono font-medium">
                      {gpsState.latestFix ? gpsState.latestFix.lat.toFixed(6) : 'Unavailable'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-secondary)]">Longitude</dt>
                    <dd className="font-mono font-medium">
                      {gpsState.latestFix ? gpsState.latestFix.lon.toFixed(6) : 'Unavailable'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-secondary)]">Horizontal accuracy</dt>
                    <dd className="font-medium">
                      {gpsState.latestFix ? `±${Math.round(gpsState.latestFix.accuracyM)} m` : 'Unavailable'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-secondary)]">Heading</dt>
                    <dd className="font-medium">
                      {gpsState.latestFix?.headingDeg !== null && gpsState.latestFix?.headingDeg !== undefined
                        ? `${Math.round(gpsState.latestFix.headingDeg)}°`
                        : 'Unavailable'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-secondary)]">Fix age / time</dt>
                    <dd className="font-medium">
                      {gpsState.latestFix
                        ? `${Math.round(gpsState.staleMs / 1000)}s ago (${new Date(gpsState.latestFix.timestampMs).toLocaleTimeString()})`
                        : 'Unavailable'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--text-secondary)]">Source</dt>
                    <dd className="font-medium">{gpsState.latestFix?.source ?? 'None'}</dd>
                  </div>
                </dl>
              )}
            </div>

            {/* Recording Controls */}
            <div className="border-t border-[var(--border)] pt-4 space-y-3">
              <h3 className="text-[14px] font-semibold">Recording controls</h3>
              <label className="flex items-start gap-2.5 text-[13px]">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={gpsState.batterySaver}
                  onChange={(e) => gpsController.setBatterySaver(e.target.checked)}
                />
                <span>
                  <span className="font-medium block">Battery-aware cadence (5s interval)</span>
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    Reduces GNSS polling rate during long highway drives.
                  </span>
                </span>
              </label>
              <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                Implausible speed spikes (&gt;95 m/s) and stationary jitter (&lt;3.5 m) are filtered from travel distance while raw samples remain counted separately. Tracking works offline whenever device positioning is available, and stops immediately upon sign-out.
              </p>
              <Button variant="outline" onClick={() => gpsController.clearTrack()} disabled={gpsTrack.length === 0}>
                Clear recorded track
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* GENUINE SATELLITE DIAGNOSTICS WORKBENCH (Concept B Field Instrument) */}
      {tab === 'satellites' && (
        <div className="mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 lg:grid-cols-12 overflow-y-auto lg:overflow-hidden">
          {/* Left: Polar Sky Plot & Companion Import */}
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--border)] bg-[var(--surface)] p-4 md:p-6 overflow-y-auto space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold">Sky plot</h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Source:{' '}
                  {satelliteSnapshot.source === 'unavailable_browser'
                    ? 'Browser only (raw GNSS unavailable)'
                    : satelliteSnapshot.source === 'android_companion_imported'
                      ? `Imported Android Companion (${satelliteSnapshot.deviceName || 'file'})`
                      : satelliteSnapshot.source === 'simulated_test'
                        ? 'Simulated diagnostic test fixture'
                        : 'Live Android Companion'}
                </p>
              </div>
              <Button
                variant="outline"
                className="min-h-9 shrink-0 whitespace-nowrap px-3 py-1.5 text-[13px]"
                onClick={() => void handleCheckSatelliteStatus()}
                disabled={checkingSat}
              >
                <Satellite size={14} />
                {checkingSat ? 'Checking...' : 'Check satellite status'}
              </Button>
            </div>

            <SatelliteSkyPlot
              satellites={satelliteSnapshot.satellites}
              unavailableMessage={
                satelliteSnapshot.satellites.length === 0 ? satelliteSnapshot.notes : undefined
              }
            />

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px] font-medium hover:bg-[var(--surface-subtle)]">
                <Upload size={15} />
                <span>Import Android Companion JSON</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  className="sr-only"
                  onChange={(e) => void handleImportAndroidDiagnostics(e)}
                />
              </label>
              {satelliteSnapshot.source !== 'unavailable_browser' && (
                <Button
                  variant="ghost"
                  onClick={() => setSatelliteSnapshot(UNAVAILABLE_BROWSER_SNAPSHOT)}
                >
                  Clear imported snapshot
                </Button>
              )}
            </div>
            {importError && (
              <div role="alert" className="text-[12px] text-[var(--status-danger)]">
                {importError}
              </div>
            )}
          </div>

          {/* Right: Summary Instrument Strip + C/N0 Signal Strength Profile + Measurement Table */}
          <div className="lg:col-span-7 bg-[var(--surface)] p-4 md:p-6 overflow-y-auto space-y-5">
            <h2 className="text-[16px] font-semibold">Browser &amp; native measurement details</h2>

            <dl className="grid grid-cols-2 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] text-[12px] tabular-nums">
              <div className="p-3">
                <dt className="text-[var(--text-secondary)]">Observed satellites</dt>
                <dd className="mt-0.5 text-[16px] font-semibold">
                  {satelliteSnapshot.source === 'unavailable_browser'
                    ? 'Unavailable'
                    : satelliteSnapshot.satellites.length}
                </dd>
              </div>
              <div className="p-3">
                <dt className="text-[var(--text-secondary)]">Used in fix</dt>
                <dd className="mt-0.5 text-[16px] font-semibold">
                  {satelliteSnapshot.source === 'unavailable_browser'
                    ? 'Unavailable'
                    : satelliteSnapshot.satellites.filter((s) => s.usedInFix).length}
                </dd>
              </div>
              <div className="p-3">
                <dt className="text-[var(--text-secondary)]">Acquisition (TTFF)</dt>
                <dd className="mt-0.5 text-[16px] font-semibold">
                  {satelliteSnapshot.ttffMs !== null ? `${(satelliteSnapshot.ttffMs / 1000).toFixed(1)} s` : 'Unavailable'}
                </dd>
              </div>
            </dl>

            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-b border-[var(--border)] pb-4 text-[12px] tabular-nums">
              <div>
                <dt className="text-[var(--text-secondary)]">Measurement timestamp</dt>
                <dd className="font-medium">
                  {satelliteSnapshot.measurementTimestampMs
                    ? new Date(satelliteSnapshot.measurementTimestampMs).toLocaleString()
                    : 'Unavailable'}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-secondary)]">Browser fix accuracy</dt>
                <dd className="font-medium">
                  {gpsState.latestFix ? `±${Math.round(gpsState.latestFix.accuracyM)} m` : 'No browser fix'}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-secondary)]">Permission status</dt>
                <dd className="font-medium capitalize">{gpsState.permission}</dd>
              </div>
            </dl>

            {satelliteSnapshot.satellites.length > 0 ? (
              <div className="space-y-5">
                {/* C/N0 Signal Strength Profile (dB-Hz) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold">Signal strength profile (C/N0 dB-Hz)</h3>
                    <span className="text-[11px] text-[var(--text-secondary)]">Scale 0 to 50 dB-Hz</span>
                  </div>
                  <div className="space-y-1.5">
                    {satelliteSnapshot.satellites.slice(0, 12).map((sat) => {
                      const ratio = sat.cn0DbHz !== null ? Math.min(1, Math.max(0.04, sat.cn0DbHz / 50)) : 0
                      return (
                        <div key={`bar-${sat.constellation}-${sat.svid}`} className="grid grid-cols-[88px_1fr_54px] items-center gap-3 text-[12px] tabular-nums">
                          <span className="font-mono font-medium">
                            {sat.constellation === 'IRNSS' ? 'IRN' : sat.constellation.slice(0, 3)}-{sat.svid}
                          </span>
                          <div className="h-2 w-full overflow-hidden rounded bg-[var(--surface-subtle)]">
                            <div
                              className="h-full w-full origin-left rounded"
                              style={{
                                transform: `scaleX(${ratio})`,
                                backgroundColor: CONSTELLATION_COLORS[sat.constellation],
                              }}
                            />
                          </div>
                          <span className="text-right font-mono text-[var(--text-secondary)]">
                            {sat.cn0DbHz !== null ? sat.cn0DbHz.toFixed(1) : 'N/A'}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Satellite Measurement Table */}
                <div className="max-h-72 overflow-y-auto rounded-md border border-[var(--border)]" tabIndex={0}>
                  <table className="w-full text-left text-[12px] tabular-nums">
                    <thead className="sticky top-0 bg-[var(--surface-subtle)] border-b border-[var(--border)]">
                      <tr>
                        <th className="px-3 py-2 font-medium">PRN</th>
                        <th className="px-3 py-2 font-medium">Constellation</th>
                        <th className="px-3 py-2 font-medium">El / Az</th>
                        <th className="px-3 py-2 font-medium">C/N0</th>
                        <th className="px-3 py-2 font-medium">Fix</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {satelliteSnapshot.satellites.map((sat) => (
                        <tr key={`${sat.constellation}-${sat.svid}`}>
                          <td className="px-3 py-2 font-mono font-medium">{sat.svid}</td>
                          <td className="px-3 py-2">{CONSTELLATION_LABELS[sat.constellation]}</td>
                          <td className="px-3 py-2 font-mono">
                            {Math.round(sat.elevationDeg)}° / {Math.round(sat.azimuthDeg)}°
                          </td>
                          <td className="px-3 py-2 font-mono">
                            {sat.cn0DbHz !== null ? `${sat.cn0DbHz.toFixed(1)} dB-Hz` : 'N/A'}
                          </td>
                          <td className="px-3 py-2">
                            {sat.usedInFix ? (
                              <StatusTag tone="safe">Used</StatusTag>
                            ) : (
                              <StatusTag tone="neutral">Observed</StatusTag>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-[13px] text-[var(--text-secondary)] space-y-2">
                <div className="font-semibold text-[var(--text-primary)]">
                  Android Native Companion Integration
                </div>
                <p>{satelliteSnapshot.notes}</p>
                <p>
                  Physical phone NavIC (IRNSS L5) reception remains uncertified until tested outdoors with the companion APK (app-debug.apk). Imported files are tagged explicitly and never represent live browser satellite locks.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* AUTHORIZED FLEET TRACKING (Map + Tabular Vehicle Roster + Inspector) */}
      {tab === 'fleet' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12 overflow-y-auto lg:overflow-hidden">
          {/* Left Fleet Map */}
          <div className="relative min-h-[260px] lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--border)]">
            <MapBoundary
              fallback={
                <div className="flex h-full items-center justify-center p-6 text-[13px] text-[var(--text-secondary)]">
                  Fleet map unavailable in this context.
                </div>
              }
            >
              <OperationsMap
                roads={roadsGeo}
                fastest={fastestGeo}
                detour={detourGeo}
                avoided={avoidedGeo}
                incidents={incidents}
                districtBoundaries={districtBoundaries}
                showLayers={layers}
                terrain={terrain}
                riskAlert={status?.risk_alert ?? 0.7}
                selectedRouteKey={selectedRouteKey}
                autoFitRoute
                cameraStateRef={cameraStateRef}
                onTerrainActive={setTerrainActive}
                onViewport={setViewport}
              >
                {fleet.frame?.vehicles.map((vehicle) => (
                  <Marker key={vehicle.id} longitude={vehicle.position.lon} latitude={vehicle.position.lat} style={{ zIndex: 5 }}>
                    <button
                      type="button"
                      onClick={() => setSelectedVehicleId(vehicle.id)}
                      title={`${vehicle.code} (SIMULATED)`}
                      aria-label={`${vehicle.code} ${vehicle.cargo}`}
                      className={cn('truck-pin', vehicle.status === 'waiting' && 'truck-waiting')}
                    >
                      <Truck size={12} />
                    </button>
                  </Marker>
                ))}
              </OperationsMap>
            </MapBoundary>
          </div>

          {/* Right Roster Table & Selected Inspector */}
          <div className="lg:col-span-7 flex flex-col min-h-0 bg-[var(--surface)] overflow-y-auto">
            <div className="border-b border-[var(--border)] p-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold">Vehicle &amp; device roster</h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Simulated WebSocket convoys are strictly separated from authenticated live devices.
                </p>
              </div>
              <div className="relative w-full sm:w-56">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-[var(--text-secondary)]" />
                <input
                  type="search"
                  value={vehicleSearch}
                  onChange={(e) => setVehicleSearch(e.target.value)}
                  placeholder="Search code or cargo"
                  className="h-8 w-full rounded border border-[var(--border)] bg-[var(--surface-subtle)] pl-8 pr-2 text-[12px]"
                />
              </div>
            </div>

            {!authSession && (
              <div className="border-b border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2.5 text-[12px] text-[var(--text-secondary)]">
                Private enrolled devices require operator sign-in in Settings or Operations. Public view displays simulated demonstration convoys only (SIMULATED).
              </div>
            )}

            <div className="grid flex-1 grid-cols-1 md:grid-cols-12 min-h-0">
              <div className="md:col-span-7 divide-y divide-[var(--border)] border-b md:border-b-0 md:border-r border-[var(--border)] overflow-y-auto" tabIndex={0}>
                {combinedVehicles.map((v) => (
                  <button
                    key={v.id}
                    data-vehicle-id={v.id}
                    type="button"
                    onClick={() => setSelectedVehicleId(v.id)}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--surface-subtle)]',
                      selectedVehicle?.id === v.id && 'bg-[var(--route-primary-tint)]',
                    )}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold">{v.code}</span>
                        <StatusTag tone={v.kind === 'Live device' ? 'safe' : 'neutral'}>
                          {v.kind === 'Simulated vehicle' ? 'SIMULATED' : 'Live'}
                        </StatusTag>
                      </div>
                      <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                        {v.cargo}, {v.updatedAt}
                      </div>
                    </div>
                    <StatusTag tone={v.stale ? 'warning' : 'accent'}>{v.status}</StatusTag>
                  </button>
                ))}
                {combinedVehicles.length === 0 && (
                  <p className="py-8 text-center text-[13px] text-[var(--text-secondary)]">
                    No vehicles match the current filter.
                  </p>
                )}
              </div>

              <div className="md:col-span-5 p-4 space-y-3">
                <h2 className="text-[14px] font-semibold">Selected vehicle details</h2>
                {selectedVehicle ? (
                  <dl className="divide-y divide-[var(--border)] text-[13px] tabular-nums">
                    <div className="flex justify-between py-2">
                      <dt className="text-[var(--text-secondary)]">Identifier</dt>
                      <dd className="font-semibold">{selectedVehicle.code}</dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-[var(--text-secondary)]">Feed provenance</dt>
                      <dd className="font-medium">{selectedVehicle.kind}</dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-[var(--text-secondary)]">Cargo</dt>
                      <dd className="font-medium">{selectedVehicle.cargo}</dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-[var(--text-secondary)]">Status</dt>
                      <dd className="font-medium">{selectedVehicle.status}</dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-[var(--text-secondary)]">Coordinates</dt>
                      <dd className="font-mono text-[12px] font-medium">
                        {Number.isFinite(selectedVehicle.lat)
                          ? `${selectedVehicle.lat.toFixed(4)}, ${selectedVehicle.lon.toFixed(4)}`
                          : 'No fix reported'}
                      </dd>
                    </div>
                    <div className="flex justify-between py-2">
                      <dt className="text-[var(--text-secondary)]">Speed</dt>
                      <dd className="font-medium">
                        {selectedVehicle.speedMps !== null
                          ? `${(selectedVehicle.speedMps * 3.6).toFixed(1)} km/h`
                          : 'Unavailable'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-[13px] text-[var(--text-secondary)]">Select a vehicle to inspect its latest state.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
