import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudRain,
  Compass,
  Eye,
  Flag,
  Fuel,
  Navigation,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useAppContext } from '../AppContext'
import { hubNames, type Hub, type RoutingMode } from '../api'
import { discoverServicesAlongRoute } from '../routeServiceDiscovery'
import { samplePreview } from '../previewPlayback'
import { computePreviewStepMetrics, type TurnStep } from '../turnByTurn'
import { fetchVerifiedPhoto } from '../verifiedPhoto'
import { Button, cn, StatusTag } from '../ui'
import { JunctionDiagramSvg } from './JunctionDiagramSvg'

const formatDuration = (seconds: number) => {
  const m = Math.round(seconds / 60)
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`
}

const formatClockTime = (epochMs: number | null | undefined) => {
  if (!epochMs || !Number.isFinite(epochMs)) return '—'
  try {
    return new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return '—'
  }
}

function JunctionPhoto({photo}: {photo: NonNullable<TurnStep['verifiedPhoto']>}) {
  const [image, setImage] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    let url: string | null = null
    setImage(null)
    void fetchVerifiedPhoto(photo.url,photo.sha256,controller.signal).then(blob=>{
      if (!blob || controller.signal.aborted) return
      url=URL.createObjectURL(blob)
      setImage(url)
    })
    return () => { controller.abort(); if(url) URL.revokeObjectURL(url) }
  },[photo.url,photo.sha256])
  return image ? <figure className="rounded border border-[var(--border)] p-2 text-[11px]">
    <img src={image} onError={()=>setImage(null)} alt="Verified street-level junction reference" className="w-full max-h-48 object-contain rounded" />
    <figcaption>{photo.attribution} · {photo.source} · {photo.license} · {photo.captureDate}</figcaption>
  </figure> : <div className="text-[11px] text-[var(--text-secondary)]">Verified photo unavailable; using the topology diagram.</div>
}

export function RouteSheet({ compact = false }: { compact?: boolean }) {
  const {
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
    status,
    ready,
    calculating,
    route,
    routeError,
    connectionError,
    offlineRoute,
    offlineRouteError,
    loadedRegion,
    computeActiveOfflineRoute,
    activeRouteEdges,
    routingWorkerClient,
    placesIndex,
    gpsState,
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
    browserCaps,
    tunnelTestActive,
    confirmLandmark,
    customDestLabel,
    routeToCoordinates,
    waypoints,
    pendingRouteReplace,
    confirmPendingRouteReplace,
    cancelPendingRouteReplace,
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
    corridorWeather,
    weatherLoading,
    refreshCorridorWeather,
  } = useAppContext()

  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [fuelRangeInput, setFuelRangeInput] = useState('')
  const [serviceAlertEnabled, setServiceAlertEnabled] = useState(true)
  const [nowTickMs, setNowTickMs] = useState(() => Date.now())
  const scenarioAvailable = status?.scenario_available === true

  useEffect(() => {
    if (!navigating && !previewActive) return
    setNowTickMs(Date.now())
    const t = window.setInterval(() => setNowTickMs(Date.now()), 5000)
    return () => window.clearInterval(t)
  }, [navigating, previewActive])

  const fuelRangeKm = fuelRangeInput.trim() && Number(fuelRangeInput) > 0 ? Number(fuelRangeInput) : null

  const previewMetrics = useMemo(() => {
    if (!previewActive || steps.length === 0) return null
    const metrics = computePreviewStepMetrics(steps, previewStepIndex, nowTickMs)
    const position = samplePreview(activeRouteEdges, steps, previewCursor)
    return metrics && position ? { ...metrics, plannedTravelledM: position.travelledM, plannedRemainingM: position.remainingM,
      plannedRemainingEtaSec: Math.round(position.remainingSec), estimatedArrivalTimeMs: nowTickMs + position.remainingSec * 1000 } : metrics
  }, [nowTickMs, previewActive, previewStepIndex, steps, activeRouteEdges, previewCursor])

  const renderCorridorWeather = () => {
    if (activeRouteEdges.length === 0 && !corridorWeather && !weatherLoading) return null
    const freshnessLabel =
      corridorWeather?.freshness === 'live'
        ? 'Live weather'
        : corridorWeather?.freshness === 'cached'
          ? `Cached weather (${corridorWeather.cachedAgeMin === undefined ? "age unknown" : `${corridorWeather.cachedAgeMin} min ago`})`
          : corridorWeather?.freshness === 'live_and_cached'
            ? 'Live + cached'
            : 'Weather unavailable'

    return (
      <div
        data-testid="corridor-weather-panel"
        data-weather-generated-at={corridorWeather?.generated_at_iso ?? ""}
        data-weather-freshness={corridorWeather?.freshness ?? "unavailable"}
        className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-[12px] space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <CloudRain size={14} className="text-[var(--primary)]" />
            Corridor weather forecast
          </span>
          <div className="flex items-center gap-1.5">
            <StatusTag tone={corridorWeather?.freshness === 'live' ? 'safe' : 'warning'}>
              {weatherLoading ? 'Updating…' : freshnessLabel}
            </StatusTag>
            <button
              type="button"
              onClick={() => void refreshCorridorWeather(true)}
              aria-label="Refresh corridor weather"
              className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 text-[11px] hover:bg-[var(--surface-hover)]"
            >
              <RefreshCw size={11} className={cn(weatherLoading && 'animate-spin')} /> Refresh
            </button>
          </div>
        </div>
        {corridorWeather && corridorWeather.checkpoints.length > 0 ? (
          <div className="space-y-1.5">
            {corridorWeather.checkpoints.map((cp, idx) => (
              <div
                key={`${cp.label}-${idx}`}
                className="flex items-center justify-between gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[11px]"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)] truncate">
                    {cp.label} <span className="text-[var(--text-secondary)]">({cp.condition_label})</span>
                  </div>
                  <div className="text-[var(--text-secondary)] truncate">{cp.advisory_note}</div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <div className="font-semibold text-[var(--text-primary)]">
                    {cp.temperature_c !== null ? `${Math.round(cp.temperature_c)}°C` : '—'}
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    {cp.precipitation_mm !== null ? `${cp.precipitation_mm.toFixed(1)} mm` : '—'}
                    {cp.wind_speed_kmh !== null ? ` · ${Math.round(cp.wind_speed_kmh)} km/h` : ''}
                  </div>
                </div>
              </div>
            ))}
            <div className="text-[10px] text-[var(--text-secondary)]">
              {corridorWeather.provider || 'Open-Meteo forecast (CC BY 4.0)'} — indexed to checkpoint arrival ETAs.
            </div>
          </div>
        ) : (
          <p className="text-[11px] text-[var(--text-secondary)]">
            {weatherLoading
              ? 'Loading ETA-indexed weather along this corridor…'
              : 'Weather checkpoints will sync when connected; route navigation stays 100% offline.'}
          </p>
        )}
      </div>
    )
  }

  const renderPreviewPanel = () => {
    if (!previewMetrics) return null
    const pStep = previewMetrics.step
    return (
      <div
        data-testid="complete-route-preview"
        data-step-index={previewMetrics.stepIndex}
        data-total-steps={previewMetrics.totalSteps}
        data-remaining-m={previewMetrics.plannedRemainingM}
        data-remaining-sec={previewMetrics.plannedRemainingEtaSec}
        className="rounded-md border border-[var(--primary)] bg-[var(--surface-subtle)] p-3 space-y-2.5 text-[12px]"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--primary)]">
              <Eye size={13} /> Route preview — planned journey.
            </span>
            <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
              Step {previewMetrics.stepIndex + 1} of {previewMetrics.totalSteps} · Planned remaining {(previewMetrics.plannedRemainingM / 1000).toFixed(1)} km ({formatDuration(previewMetrics.plannedRemainingEtaSec)})
            </div>
          </div>
          <button
            type="button"
            onClick={closePreview}
            aria-label="Close route preview"
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 text-[11px] font-medium hover:bg-[var(--surface-hover)]"
          >
            <X size={12} /> Close
          </button>
        </div>

        <div className="flex items-start justify-between gap-2.5 rounded border border-[var(--border)] bg-[var(--surface)] p-2.5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-[18px] font-semibold tabular-nums text-[var(--route-primary)]">
              {pStep.distanceM >= 1000 ? `${(pStep.distanceM / 1000).toFixed(1)} km` : `${pStep.distanceM} m`}
            </div>
            <div className="text-[14px] font-semibold text-[var(--text-primary)]">{pStep.instruction}</div>
            {pStep.destinationSign && (
              <div className="inline-block rounded bg-[var(--nav-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--nav-text)] border border-[var(--border)]">
                Sign: {pStep.destinationSign}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px]">
              {pStep.trafficControl && (
                <StatusTag tone="warning">
                  {pStep.trafficControl === 'traffic_signals'
                    ? 'Traffic signals mapped'
                    : pStep.trafficControl === 'stop'
                      ? 'Stop control mapped'
                      : `Control: ${pStep.trafficControl}`}
                </StatusTag>
              )}
              {pStep.turnLanes && <StatusTag tone="neutral">Lanes: {pStep.turnLanes}</StatusTag>}
            </div>
          </div>
          <JunctionDiagramSvg
            geometry={pStep.junctionGeometry}
            kind={pStep.kind}
            trafficControl={pStep.trafficControl}
            turnLanes={pStep.turnLanes}
            size={84}
          />
        </div>

        <div className="text-[11px] text-[var(--text-secondary)]">Planned arrival if starting here now: {formatClockTime(previewMetrics.estimatedArrivalTimeMs)} · Accelerated preview, not live tracking.</div>
        {pStep.verifiedPhoto ? (
          <JunctionPhoto key={pStep.verifiedPhoto.sha256} photo={pStep.verifiedPhoto} />
        ) : (
          <div className="text-[11px] text-[var(--text-secondary)]">
            Showing verified OSM topology diagram (no direction-matched licensed street photo available at this junction).
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              disabled={previewMetrics.stepIndex <= 0}
              className="min-h-7 px-2 text-[11px]"
              onClick={() => stepPreview(-1)}
            >
              <ChevronLeft size={13} /> Prev
            </Button>
            <Button
              variant="outline"
              className="min-h-7 px-2 text-[11px]"
              disabled={previewMetrics.stepIndex >= previewMetrics.totalSteps - 1}
              onClick={() => setPreviewPlaying((p) => !p)}
            >
              {previewPlaying ? <Pause size={13} /> : <Play size={13} />}
              {previewPlaying ? 'Pause' : 'Play'}
            </Button>
            <Button
              variant="outline"
              disabled={previewMetrics.stepIndex >= previewMetrics.totalSteps - 1}
              className="min-h-7 px-2 text-[11px]"
              onClick={() => stepPreview(1)}
            >
              Next <ChevronRight size={13} />
            </Button>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="outline" className="min-h-7 px-2 text-[11px]" onClick={() => openPreview(0)}>Restart</Button>
            {([1, 2, 4] as const).map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => setPreviewSpeed(spd)}
                className={cn(
                  'h-7 rounded border px-1.5 text-[11px] tabular-nums',
                  previewSpeed === spd
                    ? 'border-[var(--primary)] bg-[var(--surface)] font-semibold text-[var(--primary)]'
                    : 'border-[var(--border)] text-[var(--text-secondary)]',
                )}
              >
                {spd}x
              </button>
            ))}
            {!navigating && (
              <Button variant="primary" className="min-h-7 px-2.5 text-[11px]" onClick={startNavigation}>
                <Navigation size={12} /> Start live
              </Button>
            )}
          </div>
        </div>
      </div>
    )
  }

  const renderPendingConfirmation = () => {
    if (!pendingRouteReplace) return null
    return (
      <div
        role="alertdialog"
        aria-label="Confirm route update"
        className="rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-2.5 text-[12px] space-y-2"
      >
        <div className="font-semibold text-[var(--status-warning)]">
          {pendingRouteReplace.kind === 'add_stop'
            ? `Add "${pendingRouteReplace.label}" as an intermediate stop on active route?`
            : `Replace current active route with navigation to "${pendingRouteReplace.label}"?`}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="primary" className="min-h-7 px-2.5 text-[11px]" onClick={() => void confirmPendingRouteReplace()}>
            Confirm
          </Button>
          <Button variant="outline" className="min-h-7 px-2.5 text-[11px]" onClick={cancelPendingRouteReplace}>
            Cancel
          </Button>
        </div>
      </div>
    )
  }

  const alongRouteFuel = useMemo(() => {
    if (!navigating || !serviceAlertEnabled || placesIndex.size === 0 || activeRouteEdges.length === 0) return []
    return discoverServicesAlongRoute(
      placesIndex.getAll(),
      activeRouteEdges,
      routingWorkerClient.getLoadedIndex(),
      {
        category: 'vehicle',
        subcategories: ['fuel'],
        aheadOnly: true,
        currentPos: gpsState.latestFix ? { lon: gpsState.latestFix.lon, lat: gpsState.latestFix.lat } : null,
        fuelRangeKm,
        maxResults: 2,
      },
    )
  }, [activeRouteEdges, fuelRangeKm, gpsState.latestFix, navigating, placesIndex, routingWorkerClient, serviceAlertEnabled])

  const primaryModeChoices: Array<{ id: RoutingMode; label: string }> = [
    { id: 'fastest', label: 'Fastest' },
    { id: 'shortest', label: 'Shortest' },
    { id: 'risk_weighted', label: 'Risk-informed' },
  ]

  // Focused Turn-by-Turn Navigation & Route Preview HUD
  if (navigating) {
    const isPreview = previewActive && previewMetrics !== null
    const displayStep = isPreview ? previewMetrics.step : (navProgress?.activeStep ?? steps[0])
    const completedSet = new Set(navProgress?.completedStepIds ?? [])
    const sessionState = navProgress?.sessionState ?? 'WAITING_FOR_LOCATION'
    const distTurn = isPreview
      ? displayStep?.distanceM ?? 0
      : navProgress?.distanceToTurnM ?? displayStep?.distanceM ?? 0
    const origDist = navProgress?.originalDistanceM ?? (offlineRoute ? offlineRoute[selectedRouteKey].distanceM : route ? route[selectedRouteKey].distance_m : 0)
    const travelledDist = navProgress?.distanceTravelledM ?? 0
    const remDist = navProgress?.remainingDistanceM ?? (offlineRoute ? offlineRoute[selectedRouteKey].distanceM : route ? route[selectedRouteKey].distance_m : 0)
    const remEta = navProgress?.remainingEtaSec ?? (offlineRoute ? offlineRoute[selectedRouteKey].etaSec : route ? route[selectedRouteKey].eta_sec : 0)
    const arrivalMs = navProgress?.estimatedArrivalTimeMs ?? (nowTickMs + remEta * 1000)
    const fixAgeSec = navProgress?.lastValidFixTimestampMs
      ? Math.max(0, Math.round((nowTickMs - navProgress.lastValidFixTimestampMs) / 1000))
      : null
    const speedKmh =
      navProgress?.observedSpeedMps !== null && navProgress?.observedSpeedMps !== undefined
        ? Math.round(navProgress.observedSpeedMps * 3.6)
        : gpsState.latestFix?.speedMps !== null && gpsState.latestFix?.speedMps !== undefined
          ? Math.round(gpsState.latestFix.speedMps * 3.6)
          : null

    const statusBadge =
      sessionState === 'PAUSED' || navigationPaused
        ? { label: 'Paused', tone: 'warning' as const }
        : sessionState === 'WAITING_FOR_LOCATION'
          ? { label: 'Waiting for location', tone: 'warning' as const }
          : sessionState === 'LOCATION_DEGRADED'
            ? { label: 'Location degraded', tone: 'danger' as const }
            : sessionState === 'OFF_ROUTE' || sessionState === 'RECALCULATING'
              ? { label: 'Off route, recalculating', tone: 'warning' as const }
              : sessionState === 'ARRIVED'
                ? { label: 'Arrived', tone: 'safe' as const }
                : { label: 'Active guidance', tone: 'accent' as const }

    const showAlongService =
      !isPreview &&
      sessionState !== 'EXECUTING_MANEUVER' &&
      distTurn > 150 &&
      alongRouteFuel.length > 0

    return (
      <div data-testid="live-navigation-hud" data-session-state={sessionState} data-step-index={navProgress?.activeStepIndex ?? -1} data-remaining-m={remDist} data-remaining-sec={remEta} data-arrival-ms={arrivalMs} data-route-revision={navProgress?.routeRevision ?? 0} data-fix-timestamp={navProgress?.lastValidFixTimestampMs ?? 0} className="flex h-full flex-col justify-between gap-3 p-4 overflow-y-auto">
        <div className="space-y-3">
          {renderPendingConfirmation()}

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
            <StatusTag tone={statusBadge.tone}>{statusBadge.label}</StatusTag>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                className="min-h-8 px-2 text-[12px]"
                onClick={() => (previewActive ? closePreview() : openPreview(displayStep?.index ?? 0))}
              >
                <Eye size={13} /> {previewActive ? 'Live HUD' : 'Preview'}
              </Button>
              <Button
                variant="outline"
                className="min-h-8 px-2 text-[12px]"
                onClick={navigationPaused ? resumeNavigation : pauseNavigation}
              >
                {navigationPaused ? <Play size={13} /> : <Pause size={13} />}
                {navigationPaused ? 'Resume' : 'Pause'}
              </Button>
              <button
                type="button"
                aria-label={
                  !browserCaps.speechSynthesis
                    ? 'Visual only — speech unavailable'
                    : voiceEnabled
                      ? 'Voice on — mute guidance'
                      : 'Voice off — enable guidance'
                }
                disabled={!browserCaps.speechSynthesis}
                onClick={() => setVoiceEnabled(!voiceEnabled)}
                className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border)] px-2 text-[12px] disabled:opacity-50"
              >
                {voiceEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                {browserCaps.speechSynthesis ? (voiceEnabled ? 'Voice on' : 'Voice off') : 'Visual only'}
              </button>
              <Button
                variant="danger"
                className="min-h-8 px-2.5 text-[12px]"
                onClick={stopNavigation}
              >
                <X size={14} /> Exit
              </Button>
            </div>
          </div>

          {waypoints.length > 0 && (
            <div className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
              Waypoints: <span className="font-medium text-[var(--text-primary)]">{waypoints.map((w) => w.label).join(' → ')}</span>
            </div>
          )}

          {sessionState === 'WAITING_FOR_LOCATION' && (
            <div className="rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-2.5 text-[12px] text-[var(--status-warning)]">
              GPS fix unavailable. Active route progression and automatic step completion remain paused until a valid position is received. Use Preview below to inspect upcoming maneuvers.
            </div>
          )}

          {renderCorridorWeather()}
          {renderPreviewPanel()}

          {!isPreview && displayStep && (
            <div className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-[24px] font-semibold tabular-nums leading-none text-[var(--route-primary)]">
                    {distTurn >= 1000 ? `${(distTurn / 1000).toFixed(1)} km` : `${distTurn} m`}
                  </div>
                  <div className="text-[15px] font-semibold leading-snug text-[var(--text-primary)]">
                    {displayStep.instruction}
                  </div>
                  {displayStep.destinationSign && (
                    <div className="inline-block rounded bg-[var(--nav-surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--nav-text)] border border-[var(--border)]">
                      Destination sign: {displayStep.destinationSign}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {displayStep.trafficControl && (
                      <StatusTag tone="warning">
                        {displayStep.trafficControl === 'traffic_signals'
                          ? 'Traffic signals mapped'
                          : displayStep.trafficControl === 'stop'
                            ? 'Stop sign mapped'
                            : displayStep.trafficControl}
                      </StatusTag>
                    )}
                    {displayStep.turnLanes && (
                      <StatusTag tone="neutral">Lanes: {displayStep.turnLanes}</StatusTag>
                    )}
                  </div>
                  {navProgress?.nextStep && (
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Then: {navProgress.nextStep.instruction}
                    </div>
                  )}
                </div>
                <JunctionDiagramSvg
                  geometry={displayStep.junctionGeometry}
                  kind={displayStep.kind}
                  trafficControl={displayStep.trafficControl}
                  turnLanes={displayStep.turnLanes}
                  size={92}
                />
              </div>
              {displayStep.verifiedPhoto && (
                <JunctionPhoto key={displayStep.verifiedPhoto.sha256} photo={displayStep.verifiedPhoto} />
              )}
            </div>
          )}

          {/* Optional Advisory Landmark Hint & Confirmation (Never Fakes GPS Movement) */}
          {displayStep?.landmarkHint && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[12px]">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                  <Flag size={13} className="text-[var(--primary)]" />
                  <span>Landmark: {displayStep.landmarkHint.name}</span>
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {displayStep.manualLandmarkConfirmedAtMs
                    ? 'Marked passed by user (advisory context only)'
                    : `${displayStep.landmarkHint.category}, ${displayStep.landmarkHint.distanceToManeuverM} m (${displayStep.landmarkHint.sourceRecordId})`}
                </div>
              </div>
              {!displayStep.manualLandmarkConfirmedAtMs && (
                <Button
                  variant="outline"
                  className="min-h-7 px-2 text-[11px] shrink-0"
                  onClick={() => confirmLandmark(displayStep.id)}
                >
                  Mark passed
                </Button>
              )}
            </div>
          )}

          <div className="rounded-md border border-[var(--border)] text-[12px] tabular-nums overflow-hidden">
            <div className="grid grid-cols-3 divide-x divide-[var(--border)]">
              <div className="p-2">
                <div className="text-[11px] text-[var(--text-secondary)]">Remaining</div>
                <div className="text-[15px] font-semibold">{(remDist / 1000).toFixed(1)} km</div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  {(travelledDist / 1000).toFixed(1)} / {(origDist / 1000).toFixed(1)} km
                </div>
              </div>
              <div className="p-2">
                <div className="text-[11px] text-[var(--text-secondary)]">Duration</div>
                <div className="text-[15px] font-semibold">{formatDuration(remEta)}</div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  ETA {formatClockTime(arrivalMs)}
                </div>
              </div>
              <div className="p-2">
                <div className="text-[11px] text-[var(--text-secondary)]">Telemetry</div>
                <div className="text-[14px] font-semibold">{speedKmh !== null ? `${speedKmh} km/h` : '—'}</div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  ±{Math.round(navProgress?.accuracyM ?? matchedState?.uncertaintyM ?? 0)} m · {fixAgeSec !== null ? `${fixAgeSec}s fix` : 'No fix'}
                </div>
              </div>
            </div>
            <div className="border-t border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-[10px] text-[var(--text-secondary)]">
              Estimated arrival time — live traffic unavailable{customDestLabel ? ` · Dest: ${customDestLabel}` : ''}
            </div>
          </div>

          {showAlongService && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-[12px]">
              <div className="flex items-center gap-2 min-w-0">
                <Fuel size={14} className="text-[var(--primary)] shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium truncate">
                    {alongRouteFuel[0].place.name || 'Mapped fuel station'} ahead
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                    {alongRouteFuel[0].detourDistanceM !== null
                      ? `+${(alongRouteFuel[0].detourDistanceM / 1000).toFixed(1)} km road detour`
                      : `${(alongRouteFuel[0].distanceFromRouteM / 1000).toFixed(1)} km off route`}
                  </div>
                </div>
              </div>
              <Button
                variant="outline"
                className="min-h-7 px-2 text-[11px] shrink-0"
                onClick={() =>
                  void routeToCoordinates(
                    { lon: alongRouteFuel[0].place.lon, lat: alongRouteFuel[0].place.lat },
                    alongRouteFuel[0].place.name || 'Fuel station',
                  )
                }
              >
                Detour
              </Button>
            </div>
          )}

          {matchedState && (
            <div className="border-t border-[var(--border)] pt-2.5 text-[12px] space-y-1">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Localization</span>
                <span className="font-medium tabular-nums">
                  {matchedState.mode === 'dead_reckoning' ? `Estimated DR (±${matchedState.uncertaintyM}m)` : `${matchedState.mode} (±${matchedState.uncertaintyM}m)`}
                </span>
              </div>
              {tunnelTestActive && (
                <div className="text-[var(--status-warning)]">
                  Estimated dead-reckoning mode active (bounded 60 s / 200 m max).
                </div>
              )}
              {matchedState.warning && <div className="text-[var(--status-warning)]">{matchedState.warning}</div>}
            </div>
          )}

          {steps.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--border)] pt-2.5">
              <div className="flex items-center justify-between text-[12px] font-medium text-[var(--text-secondary)]">
                <span>Full journey maneuvers ({steps.length})</span>
              </div>
              <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1">
                  <Compass size={12} /> Remaining fuel range (km)
                </span>
                <input
                  type="number"
                  min={1}
                  placeholder="Optional"
                  value={fuelRangeInput}
                  onChange={(e) => setFuelRangeInput(e.target.value)}
                  className="h-6 w-20 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 text-[11px]"
                  aria-label="Remaining fuel range in km"
                />
              </label>
              <ol className="max-h-56 overflow-y-auto space-y-1.5 pr-1" tabIndex={0} aria-label="Turn-by-turn navigation steps">
                {steps.map((s) => {
                  const done = completedSet.has(s.id)
                  const isCurrent = displayStep?.id === s.id
                  return (
                    <li
                      key={s.id}
                      className={cn(
                        'flex justify-between gap-2 border-b border-[var(--border)] py-1.5 text-[12px] last:border-b-0',
                        done && 'opacity-55 line-through',
                        isCurrent && 'font-semibold text-[var(--route-primary)]',
                      )}
                    >
                      <span className="inline-flex items-start gap-1.5 min-w-0">
                        {done ? (
                          <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-[var(--status-safe)]" />
                        ) : (
                          <span className="shrink-0 font-semibold text-[var(--primary)] tabular-nums">{s.index + 1}.</span>
                        )}
                        <span className="min-w-0 break-words">{s.instruction}</span>
                      </span>
                      <span className="shrink-0 text-[var(--text-secondary)] tabular-nums">
                        {s.distanceM >= 1000 ? `${(s.distanceM / 1000).toFixed(1)} km` : `${s.distanceM} m`}
                      </span>
                    </li>
                  )
                })}
              </ol>
            </div>
          )}
        </div>

        <div className="border-t border-[var(--border)] pt-2.5 space-y-2">
          <label className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span>Service reminders (fuel, hospitals along route)</span>
            <input
              type="checkbox"
              checked={serviceAlertEnabled}
              onChange={(e) => setServiceAlertEnabled(e.target.checked)}
            />
          </label>
          <p className="text-[11px] text-[var(--text-secondary)]">
            Verify physical road signs and closures continuously. Lower hazard exposure does not guarantee road safety.
          </p>
        </div>
      </div>
    )
  }

  const effectiveDetour = offlineRoute ? {
    distance_m: offlineRoute.detour.distanceM,
    eta_sec: offlineRoute.detour.etaSec,
    unknown_risk_edges: offlineRoute.detour.unknownRiskEdges,
  } : route?.detour ?? null

  const effectiveFastest = offlineRoute ? {
    distance_m: offlineRoute.fastest.distanceM,
    eta_sec: offlineRoute.fastest.etaSec,
    unknown_risk_edges: offlineRoute.fastest.unknownRiskEdges,
  } : route?.fastest ?? null

  return (
    <div className={cn('flex flex-col gap-3.5 overflow-y-auto p-4', compact && 'p-3 gap-3')}>
      {renderPendingConfirmation()}
      <div className="flex items-center justify-between">
        <h2 className="text-[16px] font-semibold">Route options</h2>
        {loadedRegion && (
          <StatusTag tone="accent">{loadedRegion} loaded</StatusTag>
        )}
      </div>

      {/* Origin & Destination */}
      <div className="space-y-2">
        <div className="flex items-end gap-2">
          <label htmlFor="route-origin" className="flex-1 text-[12px] font-medium text-[var(--text-secondary)]">
            Starting point
            <select
              id="route-origin"
              value={origin}
              onChange={(e) => setOrigin(e.target.value as Hub)}
              className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[13px] text-[var(--text-primary)]"
            >
              {hubNames.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            aria-label="Swap origin and destination"
            onClick={() => {
              const prev = origin
              setOrigin(destination)
              setDestination(prev)
            }}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]"
          >
            <ArrowDownUp size={15} />
          </button>
        </div>

        <label htmlFor="route-dest" className="block text-[12px] font-medium text-[var(--text-secondary)]">
          Destination
          <select
            id="route-dest"
            value={destination}
            onChange={(e) => setDestination(e.target.value as Hub)}
            className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[13px] text-[var(--text-primary)]"
          >
            {hubNames.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* 3 Primary Modes */}
      <div role="group" aria-label="Primary route mode" className="grid grid-cols-3 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-0.5">
        {primaryModeChoices.map((m) => (
          <button
            key={m.id}
            type="button"
            aria-pressed={routingMode === m.id}
            onClick={() => setRoutingMode(m.id)}
            className={cn(
              'h-8 rounded px-2 text-[12px] font-medium transition-colors',
              routingMode === m.id
                ? 'bg-[var(--surface)] text-[var(--text-primary)] font-semibold shadow-[var(--shadow-sm)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Advanced Options Collapsible */}
      <div className="border-t border-[var(--border)] pt-2">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          aria-expanded={advancedOpen}
          className="flex w-full items-center justify-between text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <span>Advanced routing &amp; monsoon options</span>
          {advancedOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>

        {advancedOpen && (
          <div className="mt-2.5 space-y-2.5 text-[12px]">
            <label className="block font-medium text-[var(--text-secondary)]">
              Specialized mode
              <select
                value={routingMode}
                onChange={(e) => setRoutingMode(e.target.value as RoutingMode)}
                className="mt-1 h-9 w-full rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 text-[13px] text-[var(--text-primary)]"
              >
                <option value="risk_weighted">Risk-informed (recommended)</option>
                <option value="fastest">Fastest (minimum ETA)</option>
                <option value="shortest">Shortest distance</option>
                <option value="emergency">Emergency response</option>
                <option value="essential_commodity">Essential commodity supply</option>
                <option value="vehicle_restricted">Vehicle-restricted corridor</option>
              </select>
            </label>

            <div>
              <span className="block font-medium text-[var(--text-secondary)] mb-1">Hazard aversion</span>
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  ['low', 'Low'],
                  ['balanced', 'Balanced'],
                  ['maximum_safety', 'Conservative'],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={aversion === id}
                    onClick={() => setAversion(id)}
                    className={cn(
                      'h-8 rounded border text-[12px]',
                      aversion === id
                        ? 'border-[var(--primary)] bg-[var(--surface)] text-[var(--text-primary)] font-semibold ring-1 ring-[var(--primary)]'
                        : 'border-[var(--border)] text-[var(--text-secondary)]',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-[var(--text-secondary)]">
                Weight (t)
                <input
                  type="number"
                  step="0.5"
                  placeholder="e.g. 16"
                  value={weightT}
                  onChange={(e) => setWeightT(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 text-[12px] text-[var(--text-primary)]"
                />
              </label>
              <label className="text-[var(--text-secondary)]">
                Height (m)
                <input
                  type="number"
                  step="0.1"
                  placeholder="e.g. 4.2"
                  value={heightM}
                  onChange={(e) => setHeightM(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 text-[12px] text-[var(--text-primary)]"
                />
              </label>
            </div>

            <div className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 space-y-1.5">
              <label className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={scenario && scenarioAvailable}
                  disabled={!scenarioAvailable}
                  onChange={(e) => setScenario(e.target.checked)}
                />
                Simulate 24h rainfall scenario ({rain} mm)
              </label>
              <input
                type="range"
                min={0}
                max={250}
                value={rain}
                disabled={!scenario || !scenarioAvailable}
                onChange={(e) => setRain(Number(e.target.value))}
                className="w-full"
                aria-label="Simulated rainfall in millimeters"
              />
            </div>
          </div>
        )}
      </div>

      {/* Route Comparison Section */}
      <div className="border-t border-[var(--border)] pt-3 space-y-2.5" aria-live="polite">
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold">Route comparison</h3>
          {loadedRegion && (
            <button
              type="button"
              onClick={() => void computeActiveOfflineRoute()}
              className="text-[12px] font-medium text-[var(--primary)] hover:underline"
            >
              Compute locally ({loadedRegion})
            </button>
          )}
        </div>

        {renderCorridorWeather()}

        {calculating && <p className="text-[13px] text-[var(--text-secondary)]">Calculating route options…</p>}
        {(routeError || offlineRouteError) && (
          <p className="text-[12px] text-[var(--status-warning)]">{routeError || offlineRouteError}</p>
        )}
        {!ready && !offlineRoute && (
          <p className="text-[12px] text-[var(--text-secondary)]">
            {connectionError || 'Connect to server or load an offline map pack to compute routes.'}
          </p>
        )}

        {effectiveDetour && effectiveFastest && !calculating && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setSelectedRouteKey('detour')}
              className={cn(
                'w-full rounded-md border p-2.5 text-left transition-colors',
                selectedRouteKey === 'detour'
                  ? 'border-[var(--route-primary)] bg-[var(--route-primary-tint)]'
                  : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]',
              )}
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[13px] font-semibold">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--route-primary)]" />
                  Risk-weighted detour
                </span>
                <span className="text-[14px] font-semibold tabular-nums">
                  {formatDuration(effectiveDetour.eta_sec)}
                </span>
              </div>
              <div className="mt-0.5 text-[12px] text-[var(--text-secondary)] tabular-nums">
                {(effectiveDetour.distance_m / 1000).toFixed(1)} km, lower estimated hazard exposure
                {effectiveDetour.unknown_risk_edges > 0 && ` (${effectiveDetour.unknown_risk_edges} unscored edges)`}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSelectedRouteKey('fastest')}
              className={cn(
                'w-full rounded-md border p-2.5 text-left transition-colors',
                selectedRouteKey === 'fastest'
                  ? 'border-[var(--route-primary)] bg-[var(--route-primary-tint)]'
                  : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]',
              )}
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[13px] font-medium">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--route-alt)]" />
                  Standard fastest
                </span>
                <span className="text-[13px] font-semibold tabular-nums">
                  {formatDuration(effectiveFastest.eta_sec)}
                </span>
              </div>
              <div className="mt-0.5 text-[12px] text-[var(--text-secondary)] tabular-nums">
                {(effectiveFastest.distance_m / 1000).toFixed(1)} km
              </div>
            </button>

            {route && (
              <div className="text-[12px] text-[var(--text-secondary)] space-y-1">
                <div>
                  {route.identical
                    ? 'Both calculations selected the same alignment.'
                    : `${route.avoided.features.length} higher-risk segments avoided.`}
                </div>
                {route.explanation && <div>{route.explanation}</div>}
                <div className="flex items-start gap-1.5 text-[11px] text-[var(--status-warning)]">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                  <span>
                    {route.safety_disclaimer ||
                      'Risk-informed passable route alternative based on available evidence; not a safety guarantee.'}
                  </span>
                </div>
              </div>
            )}

            {offlineRoute && !route && (
              <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                Offline Web Worker calculation ({offlineRoute.latencyMs} ms local). {offlineRoute.safetyDisclaimer}
              </div>
            )}

            <div className="text-[11px] text-[var(--text-secondary)]">
              Estimated arrival time — live traffic unavailable (offline speed-profile estimate).
            </div>

            {renderPreviewPanel()}

            <div className="flex items-center gap-2">
              <Button variant="primary" className="flex-1 min-h-10" onClick={startNavigation}>
                <Navigation size={15} /> Start navigation
              </Button>
              <Button
                variant="outline"
                className="min-h-10 px-3"
                disabled={steps.length === 0}
                onClick={() => (previewActive ? closePreview() : openPreview(0))}
              >
                <Eye size={15} /> {previewActive ? 'Hide preview' : 'Preview route'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
