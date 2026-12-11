import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  LocateFixed,
  MapPin,
  Mic,
  MicOff,
  Navigation,
  PhoneCall,
  Plus,
  RefreshCw,
  Route,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { useAppContext } from '../AppContext'
import { APP_BUILD_INFO } from '../buildInfo'
import type { EssentialPlaceRecord } from '../landmarkNavigation'
import { runLocalAssistantQuery, type AssistantReply } from '../localAiClient'
import { inspectOfflineVoiceCapabilities, startPushToTalkRecognition, type PushToTalkSession } from '../offlineVoice'
import { Button, StatusTag } from '../ui'

const QUICK_CHIPS: ReadonlyArray<readonly [string, string]> = [
  ['Hospital', 'Where is the nearest reachable hospital?'],
  ['Fuel ahead', 'Find a petrol station ahead on my route'],
  ['Weather', 'Is rain expected along my journey?'],
  ['112 SOS', 'What emergency contacts apply here?'],
  ['Stay', 'Find a hotel near my destination'],
  ['Food', 'Show food options along this route'],
  ['Repair', 'Find a repair shop for my truck'],
  ['Police', 'Find a police station nearby'],
  ['Phone', 'Where can I make an emergency phone call?'],
  ['Next turn', 'What is my next turn?'],
]

function formatPlaceName(p: EssentialPlaceRecord): string {
  if (p.name && p.name.trim()) return p.name.trim()
  const cat = p.subcategory.replace(/_/g, ' ')
  return `Unnamed ${cat}`
}

export function AssistantPanel({
  open,
  onClose,
  onOpenSetup,
}: {
  open: boolean
  onClose: () => void
  onOpenSetup?: () => void
}) {
  const {
    origin,
    destination,
    connectivityMode,
    connectionDiagnostic,
    status,
    route,
    offlineRoute,
    activeRouteEdges,
    routingWorkerClient,
    placesIndex,
    placesStatus,
    repairPlacesDatabase,
    emergencyDirectory,
    gpsController,
    gpsState,
    matchedState,
    navigating,
    navProgress,
    steps,
    readiness,
    satelliteSnapshot,
    regions,
    loadedRegion,
    corridorWeather,
    routeToCoordinates,
    addStopToCoordinates,
    focusPlaceOnMap,
    activateServiceOverlay,
    setAssistantHighlights,
    openPreview,
    aiReadiness,
    refreshAiReadiness,
    installOfflineAiAssistant,
    computeActiveOfflineRoute,
    authSession,
    navigate,
  } = useAppContext()

  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [aiInstalling, setAiInstalling] = useState(false)
  const [aiInstallMsg, setAiInstallMsg] = useState<string | null>(null)
  const [readinessOpen, setReadinessOpen] = useState(false)
  const [messages, setMessages] = useState<AssistantReply[]>([])
  const [lastErrorQuery, setLastErrorQuery] = useState<string | null>(null)
  const [listening, setListening] = useState(false)
  const voiceSessionRef = useRef<PushToTalkSession | null>(null)
  const voiceGeneration = useRef(0)
  const [voiceNote, setVoiceNote] = useState('')
  const [confirmedIds, setConfirmedIds] = useState<Record<string, boolean>>({})
  const [expandedDevIds, setExpandedDevIds] = useState<Record<string, boolean>>({})
  const [diagOpen, setDiagOpen] = useState(false)
  const [repairBusy, setRepairBusy] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const feedBottomRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      voiceGeneration.current++
      voiceSessionRef.current?.stop()
      voiceSessionRef.current = null
    }
  }, [])

  useEffect(() => {
    // Cleanup runs on close, logout/account change and unmount; never accept late voice callbacks.
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    voiceGeneration.current++
    voiceSessionRef.current?.stop()
    voiceSessionRef.current = null
    setListening(false)
    return () => { abortRef.current?.abort(); voiceGeneration.current++; voiceSessionRef.current?.stop(); voiceSessionRef.current = null }
  }, [open, authSession?.access_token])

  useEffect(() => {
    setMessages([])
    setConfirmedIds({})
    setExpandedDevIds({})
    setLastErrorQuery(null)
    setInput('')
  }, [authSession?.username, authSession?.access_token])

  useEffect(() => {
    if (feedBottomRef.current && typeof feedBottomRef.current.scrollIntoView === 'function') {
      feedBottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [messages.length, busy])

  const voiceCaps = inspectOfflineVoiceCapabilities()

  const lastCandidates = useMemo<EssentialPlaceRecord[]>(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m.toolOutput.referencedPlaces.length > 0) return m.toolOutput.referencedPlaces
      if (m.subResults) {
        const sub = m.subResults.flatMap((s) => s.referencedPlaces)
        if (sub.length > 0) return sub
      }
    }
    return []
  }, [messages])

  if (!open) return null

  const dbStatusLabel =
    placesIndex.size > 0
      ? `${placesIndex.size.toLocaleString()} local places`
      : placesStatus === 'loading'
        ? 'Loading local places…'
        : placesStatus === 'corrupt'
          ? 'Local database needs repair'
          : 'Essential services not downloaded'

  const submitQuery = async (rawQuery: string) => {
    const trimmed = rawQuery.trim()
    if (!trimmed) return
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    setVoiceNote('')
    setLastErrorQuery(null)
    try {
      const reply = await runLocalAssistantQuery(
        trimmed,
        {
          origin,
          destination,
          connectivityMode,
          status,
          route,
          offlineRoute,
          activeRouteEdges,
          graphIndex: routingWorkerClient.getLoadedIndex(),
          placesIndex,
          placesStatus,
          lastCandidatePlaces: lastCandidates,
          emergencyDirectory,
          gpsState,
          matchedState,
          navigating,
          navProgress,
          steps,
          readiness,
          satelliteSnapshot,
          regions,
          loadedRegion,
          corridorWeather,
        },
        { signal: ctrl.signal },
      )
      if (!ctrl.signal.aborted) {
        const subHints = (reply.subResults ?? [])
          .map((sr) => sr.mapLayerHint)
          .filter((h): h is NonNullable<typeof h> => Boolean(h))
        const allHints = [
          ...(reply.toolOutput.mapLayerHint ? [reply.toolOutput.mapLayerHint] : []),
          ...subHints,
        ]
        const wantsMapOverlay =
          /\b(on\s+(?:my\s+|the\s+)?map|show\s+(?:me\s+)?|display)\b/i.test(trimmed) ||
          allHints.length > 0
        if (wantsMapOverlay && allHints.length > 0) {
          const mergedKeys = Array.from(new Set(allHints.flatMap((h) => h.layers)))
          const scope = allHints[0].scope
          activateServiceOverlay(mergedKeys, scope)
        }
        const collectedPlaces = reply.subResults
          ? reply.subResults.flatMap((sr) => sr.referencedPlaces.slice(0, 4))
          : reply.toolOutput.referencedPlaces.slice(0, 6)
        if (collectedPlaces.length > 0) {
          setAssistantHighlights(collectedPlaces)
          if (wantsMapOverlay) {
            const top = collectedPlaces[0]
            focusPlaceOnMap({
              lon: top.lon,
              lat: top.lat,
              name: formatPlaceName(top),
              category: top.category,
            })
          }
        }
        if (reply.toolOutput.openJunctionPreview || reply.subResults?.some((sr) => sr.openJunctionPreview)) {
          openPreview(navProgress?.activeStepIndex ?? 0)
        }
        setMessages((prev) => {
          const tail = prev[prev.length - 1]
          // Prevent identical error/missing-DB messages from stacking repetitively
          if (tail && !reply.toolOutput.ok && !tail.toolOutput.ok && tail.text === reply.text && tail.query === reply.query) {
            return prev
          }
          return [...prev.slice(-18), reply]
        })
      }
    } catch (err) {
      if (!ctrl.signal.aborted && abortRef.current === ctrl && !(err instanceof DOMException && err.name === 'AbortError')) {
        setLastErrorQuery(trimmed)
        setVoiceNote(err instanceof Error ? err.message : 'Assistant request failed cleanly')
      }
    } finally {
      if (abortRef.current === ctrl) {
        setBusy(false)
      }
    }
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    const q = input
    setInput('')
    void submitQuery(q)
  }

  const handleConfirmAction = async (m: AssistantReply) => {
    const pc = m.toolOutput.pendingConfirmation
    if (!pc) return
    setConfirmedIds((prev) => ({ ...prev, [m.id]: true }))
    const pl = pc.payload as { place?: EssentialPlaceRecord }
    if (pc.action === 'add_waypoint' && pl.place) {
      await addStopToCoordinates({ lon: pl.place.lon, lat: pl.place.lat }, formatPlaceName(pl.place))
    } else if (pc.action === 'set_destination' && pl.place) {
      await routeToCoordinates({ lon: pl.place.lon, lat: pl.place.lat }, formatPlaceName(pl.place))
    }
  }

  const togglePushToTalk = () => {
    if (voiceSessionRef.current) {
      voiceGeneration.current++
      voiceSessionRef.current.stop()
      voiceSessionRef.current = null
      setListening(false)
      return
    }
    const generation = ++voiceGeneration.current
    setVoiceNote('')
    let ended = false
    const finish = () => {
      ended = true
      if (generation !== voiceGeneration.current) return
      setListening(false)
      voiceSessionRef.current = null
    }
    const sess = startPushToTalkRecognition(
      (spoken) => { if (generation === voiceGeneration.current && !ended) { void submitQuery(spoken) } },
      (err) => { if (generation === voiceGeneration.current) { setVoiceNote(err); finish() } },
      'en-IN', finish,
    )
    if (sess && !ended) { voiceSessionRef.current = sess; setListening(true) }
  }

  return (
    <aside
      aria-label="RouteShield travel assistant"
      className="pointer-events-auto flex w-[380px] max-w-[calc(100vw-24px)] max-h-[calc(100dvh-96px)] flex-col overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-md)]"
    >
      {/* Compact Header with plain-language connection & DB state */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Bot size={16} className="text-[var(--primary)] shrink-0" />
          <div className="min-w-0">
            <div className="text-[13px] font-semibold truncate text-[var(--text-primary)]">RouteShield Assistant</div>
            <div className="text-[11px] text-[var(--text-secondary)] truncate">
              {connectionDiagnostic.userLabel} · {dbStatusLabel}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-label={diagOpen ? 'Hide info diagnostics' : 'Info diagnostics'}
            onClick={() => setDiagOpen((v) => !v)}
            title="Advanced diagnostics"
            className="rounded border border-[var(--border)] px-1.5 py-1 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {diagOpen ? 'Hide info' : 'Info'}
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              aria-label="Clear assistant conversation"
              onClick={() => {
                setMessages([])
                setVoiceNote('')
                setLastErrorQuery(null)
              }}
              title="Clear conversation"
              className="rounded border border-[var(--border)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Trash2 size={13} />
            </button>
          )}
          <button
            type="button"
            aria-label="Close travel assistant"
            onClick={onClose}
            className="rounded border border-[var(--border)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Expandable Technical Diagnostics Drawer */}
      {diagOpen && (
        <div className="border-b border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2 text-[11px] space-y-1 text-[var(--text-secondary)] break-words">
          <div className="flex items-center justify-between gap-2">
            <span>State: <strong className="font-mono text-[var(--text-primary)]">{connectionDiagnostic.technicalCode}</strong></span>
            <span>Build: <strong className="font-mono text-[var(--text-primary)]">{APP_BUILD_INFO.version} ({APP_BUILD_INFO.commit})</strong></span>
          </div>
          <div>
            Backend probe: {connectionDiagnostic.latencyMs !== null ? `${connectionDiagnostic.latencyMs} ms` : 'N/A'}
            {connectionDiagnostic.httpStatus ? ` · HTTP ${connectionDiagnostic.httpStatus}` : ''} · {connectionDiagnostic.detailMessage}
          </div>
          <div>
            Local places status: <strong className="font-mono">{placesStatus}</strong> · Loaded graph: <strong className="font-mono">{loadedRegion ?? 'none'}</strong>
          </div>
        </div>
      )}

      {/* V6.1 6-Capability Readiness Matrix & Local AI Installer */}
      <div
        data-testid="ai-readiness-bar"
        className="border-b border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[11px] space-y-1.5"
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setReadinessOpen((v) => !v)
              void refreshAiReadiness()
            }}
            className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:underline"
          >
            <span>
              AI readiness:{' '}
              <strong className={aiReadiness.conversationalModel === 'ready' ? 'text-[var(--status-safe)]' : 'text-[var(--text-secondary)]'}>
                {aiReadiness.conversationalModel === 'ready'
                  ? 'Full Q4 AI ready'
                  : aiReadiness.lightweightClassifier === 'ready'
                    ? 'Deterministic + SLM classifier'
                    : 'Not installed'}
              </strong>
            </span>
            {readinessOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
          {aiReadiness.conversationalModel !== 'ready' && (
            <button
              type="button"
              data-testid="install-offline-ai-btn"
              disabled={aiInstalling}
              onClick={() => {
                setAiInstalling(true)
                setAiInstallMsg('Downloading & verifying local ONNX model (~697 MB if uncached)…')
                void installOfflineAiAssistant()
                  .then((res) => {
                    setAiInstallMsg(res.message)
                    void refreshAiReadiness()
                  })
                  .finally(() => setAiInstalling(false))
              }}
              className="inline-flex items-center gap-1 rounded border border-[var(--primary)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--primary)] hover:bg-[var(--surface-hover)] disabled:opacity-60"
            >
              <Download size={11} />
              {aiInstalling ? 'Installing AI…' : 'Install offline AI assistant'}
            </button>
          )}
        </div>
        {(aiInstallMsg || aiReadiness.conversationalPercent > 0) && aiReadiness.conversationalModel !== 'ready' && (
          <div className="text-[10.5px] text-[var(--text-secondary)] break-words">
            {aiInstallMsg || aiReadiness.conversationalDetail}
          </div>
        )}
        {readinessOpen && (
          <div
            data-testid="ai-readiness-matrix"
            className="grid grid-cols-1 gap-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-2 text-[10.5px]"
          >
            {([
              ['Essential-service data', aiReadiness.essentialData, placesIndex.size > 0 ? `${placesIndex.size.toLocaleString()} places` : 'Download offline setup'],
              ['Offline search', aiReadiness.offlineSearch, placesIndex.size > 0 ? 'Indexed & active' : 'Waiting for data'],
              ['Lightweight AI assistant', aiReadiness.lightweightClassifier, 'Local classifier + rules'],
              ['Conversational AI model', aiReadiness.conversationalModel, aiReadiness.conversationalDetail],
              ['Voice recognition', aiReadiness.voiceRecognition, voiceCaps.capabilityNote],
              ['Offline voice output', aiReadiness.voiceOutput, 'Browser speech synthesis'],
            ] as const).map(([label, phase, detail]) => (
              <div key={label} className="flex items-start justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)]">{label}</span>
                <span className="text-right text-[var(--text-secondary)]">
                  <strong
                    className={
                      phase === 'ready'
                        ? 'text-[var(--status-safe)]'
                        : phase === 'failed' || phase === 'unsupported'
                          ? 'text-[var(--status-danger)]'
                          : 'text-[var(--status-warning)]'
                    }
                  >
                    {phase.replace(/_/g, ' ')}
                  </strong>{' '}
                  — {detail}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Wrapping Quick Essential Chips (zero horizontal scrollbar) */}
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2">
        {QUICK_CHIPS.map(([label, prompt]) => (
          <button
            key={label}
            type="button"
            disabled={busy}
            onClick={() => void submitQuery(prompt)}
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-60"
          >
            {label}
          </button>
        ))}
      </div>

      {/* Missing / Corrupt Local Database Notice Banner (actionable before asking) */}
      {placesStatus === 'missing' && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 py-2 text-[11px]">
          <div className="min-w-0 flex items-center gap-1.5 text-[var(--status-warning)]">
            <AlertTriangle size={13} className="shrink-0" />
            <span className="break-words">
              {connectivityMode === 'ONLINE'
                ? 'Essential offline database not installed yet (online lookup available).'
                : 'Essential offline database not downloaded yet.'}
            </span>
          </div>
          <Button
            variant="outline"
            className="h-7 min-h-7 shrink-0 px-2 text-[11px]"
            onClick={() => {
              if (onOpenSetup) onOpenSetup()
              else navigate('offline')
            }}
          >
            <Download size={12} /> Setup
          </Button>
        </div>
      )}

      {/* Single Vertical Scroll Feed */}
      <div className="flex-1 min-h-[180px] overflow-y-auto overflow-x-hidden p-3 space-y-3 text-[12px]">
        {messages.length === 0 ? (
          <div className="space-y-2 text-[var(--text-secondary)]">
            <p className="leading-relaxed">
              Ask about hospitals, fuel stations, emergency numbers (112), accommodation, repair workshops, road conditions, or turn-by-turn steps.
            </p>
            <div className="grid grid-cols-1 gap-1.5">
              {[
                'Find a petrol station ahead on my route',
                'Where is the nearest reachable hospital?',
                'What emergency contacts apply here?',
                'How do I download offline maps?',
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void submitQuery(q)}
                  className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-left text-[11px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] break-words"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => {
            const devOpen = Boolean(expandedDevIds[m.id])
            const places = m.subResults
              ? m.subResults.flatMap((sr) => sr.referencedPlaces.slice(0, 3))
              : m.toolOutput.referencedPlaces.slice(0, 4)
            const recAction = m.toolOutput.recoveryAction
            return (
              <div key={m.id} data-testid="assistant-reply" data-reply-id={m.id} data-runtime={m.runtimeUsed} className="space-y-1.5 border-b border-[var(--border)] pb-3 last:border-b-0 min-w-0">
                <div className="font-medium text-[var(--text-primary)] break-words">{m.query}</div>
                <div className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1 min-w-0 break-words">
                      <ShieldCheck size={11} className="text-[var(--status-safe)] shrink-0" />
                      <span className="truncate">{m.toolOutput.dataSourceLabel ?? 'RouteShield Assistant'}</span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <StatusTag tone="neutral">{m.lang.toUpperCase()}</StatusTag>
                      <button
                        type="button"
                        onClick={() => setExpandedDevIds((prev) => ({ ...prev, [m.id]: !devOpen }))}
                        className="inline-flex items-center gap-0.5 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        Developer details {devOpen ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                      </button>
                    </div>
                  </div>

                  {devOpen && (
                    <div className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 font-mono text-[10px] text-[var(--text-secondary)] space-y-0.5 break-words">
                      <div>
                        Tool: {m.subResults && m.subResults.length > 1 ? m.subResults.map((s) => s.tool).join(' + ') : m.toolOutput.tool} · Latency: {m.latencyMs} ms
                      </div>
                      <div>
                        Intent conf: {Math.round(m.confidence * 100)}% · Runtime: {m.runtimeUsed} · Tier: {m.operatingTier}
                      </div>
                    </div>
                  )}

                  <p className="text-[12px] text-[var(--text-primary)] leading-relaxed whitespace-pre-line break-words">
                    {m.text}
                  </p>

                  {m.safetyBlockedReason && (
                    <div className="text-[11px] text-[var(--status-warning)] break-words">{m.safetyBlockedReason}</div>
                  )}

                  {/* Recovery Action Buttons */}
                  {recAction === 'download_offline' && (
                    <Button
                      variant="primary"
                      className="w-full min-h-8 text-[11px]"
                      onClick={() => {
                        if (onOpenSetup) onOpenSetup()
                        else navigate('offline')
                      }}
                    >
                      <Download size={12} /> Download Essential Offline Setup
                    </Button>
                  )}
                  {recAction === 'repair_db' && (
                    <Button
                      variant="outline"
                      disabled={repairBusy}
                      className="w-full min-h-8 text-[11px]"
                      onClick={() => {
                        setRepairBusy(true)
                        void repairPlacesDatabase('ner-all').finally(() => setRepairBusy(false))
                      }}
                    >
                      <RefreshCw size={12} /> {repairBusy ? 'Repairing database…' : 'Repair offline places database'}
                    </Button>
                  )}
                  {recAction === 'compute_route' && (
                    <Button
                      variant="outline"
                      className="w-full min-h-8 text-[11px]"
                      onClick={() => void computeActiveOfflineRoute()}
                    >
                      <Route size={12} /> Compute corridor route now
                    </Button>
                  )}
                  {recAction === 'enable_location' && (
                    <Button
                      variant="outline"
                      className="w-full min-h-8 text-[11px]"
                      onClick={() => gpsController.start()}
                    >
                      <LocateFixed size={12} /> Enable location
                    </Button>
                  )}
                  {recAction === 'retry' && (
                    <Button
                      variant="outline"
                      className="w-full min-h-8 text-[11px]"
                      onClick={() => void submitQuery(m.query)}
                    >
                      <RefreshCw size={12} /> Retry
                    </Button>
                  )}

                  {/* Facility Result Rows with Verified Actions */}
                  {places.map((p, pIdx) => (
                    <div key={`${m.id}-${p.placeId}-${pIdx}`} className="border-t border-[var(--border)] pt-2 space-y-1.5 min-w-0">
                      <div className="min-w-0">
                        <div className="font-medium text-[11.5px] text-[var(--text-primary)] break-words">
                          {formatPlaceName(p)}
                        </div>
                        <div className="text-[10.5px] text-[var(--text-secondary)] break-words">
                          {[
                            p.subcategory.replace(/_/g, ' '),
                            p.district || p.state || 'NER',
                            p.phone ? `Tel: ${p.phone}` : 'Tel: Not recorded',
                            p.openingHours ? `Hours: ${p.openingHours}` : 'Hours: Unknown',
                            p.lastSourceUpdate ? `OSM (${p.lastSourceUpdate.slice(0, 10)})` : p.sourceRecordId,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => focusPlaceOnMap({ lon: p.lon, lat: p.lat, name: formatPlaceName(p), category: p.category })}
                          className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-medium hover:bg-[var(--surface-hover)]"
                        >
                          <MapPin size={10} /> View on map
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void routeToCoordinates(
                              { lon: p.lon, lat: p.lat },
                              formatPlaceName(p),
                              p.category === 'emergency' ? 'emergency' : 'risk_weighted',
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-medium hover:bg-[var(--surface-hover)]"
                        >
                          <Navigation size={10} /> Navigate
                        </button>
                        <button
                          type="button"
                          onClick={() => void addStopToCoordinates({ lon: p.lon, lat: p.lat }, formatPlaceName(p))}
                          className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-medium hover:bg-[var(--surface-hover)]"
                        >
                          <Plus size={10} /> Add stop
                        </button>
                        {p.phone && (
                          <a
                            href={`tel:${p.phone.replace(/[^+\d]/g, '')}`}
                            className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--primary)] no-underline hover:bg-[var(--surface-hover)]"
                          >
                            <PhoneCall size={10} /> Call
                          </a>
                        )}
                      </div>
                    </div>
                  ))}

                  {m.toolOutput.pendingConfirmation && !confirmedIds[m.id] && (
                    <Button
                      variant="primary"
                      className="w-full min-h-8 text-[11px]"
                      onClick={() => void handleConfirmAction(m)}
                    >
                      <Check size={12} /> {m.toolOutput.pendingConfirmation.label}
                    </Button>
                  )}
                  {confirmedIds[m.id] && (
                    <div className="text-[11px] text-[var(--status-safe)]">
                      Route updated per your confirmation.
                    </div>
                  )}
                </div>
              </div>
            )
          })
        )}

        {busy && (
          <div className="flex items-center justify-between gap-2 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-2 text-[11px] text-[var(--text-secondary)]">
            <span>Searching verified local routes and services…</span>
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="font-medium text-[var(--primary)] hover:underline"
            >
              Cancel
            </button>
          </div>
        )}

        {voiceNote && (
          <div className="flex items-center justify-between gap-2 rounded border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-2.5 py-1.5 text-[11px] text-[var(--status-warning)]">
            <span className="break-words">{voiceNote}</span>
            {lastErrorQuery && (
              <button
                type="button"
                onClick={() => void submitQuery(lastErrorQuery)}
                className="shrink-0 font-medium underline"
              >
                Retry
              </button>
            )}
          </div>
        )}
        <div ref={feedBottomRef} />
      </div>

      {/* Query Input, Push-to-Talk & Cancel/Send */}
      <form onSubmit={handleSubmit} className="flex items-center gap-1.5 border-t border-[var(--border)] p-2.5">
        <button
          type="button"
          onClick={togglePushToTalk}
          title={voiceCaps.capabilityNote}
          aria-label={listening ? 'Stop voice input' : 'Push-to-talk voice query'}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
        >
          {listening ? <MicOff size={15} className="text-[var(--status-danger)]" /> : <Mic size={15} />}
        </button>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about fuel, hospital, 112, turns…"
          className="h-9 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[12px] text-[var(--text-primary)] focus:border-[var(--primary)] focus:outline-none"
        />
        {busy ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => abortRef.current?.abort()}
            aria-label="Cancel query"
            className="h-9 min-h-9 px-2.5 text-[11px]"
          >
            Cancel
          </Button>
        ) : (
          <Button type="submit" variant="primary" aria-label="Send message" disabled={!input.trim()} className="h-9 min-h-9 px-2.5">
            <Send size={14} />
          </Button>
        )}
      </form>
    </aside>
  )
}
