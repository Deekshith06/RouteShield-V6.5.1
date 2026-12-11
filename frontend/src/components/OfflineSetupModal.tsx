import { useEffect, useState } from 'react'
import { CheckCircle2, Cpu, Download, HardDrive, Map as MapIcon, ShieldAlert, Volume2, WifiOff, X } from 'lucide-react'
import { useAppContext } from '../AppContext'
import { detectWebGpuSupport, isWebLlmInstalled } from '../localAiClient'
import { type OfflinePackageProfile } from '../offlineStorage'
import { provisioningCoordinator, type ProvisioningCoordinatorState } from '../provisioningCoordinator'
import { Button, StatusTag } from '../ui'

function fmtMb(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'Checking…'
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`
}

export function OfflineSetupModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { readiness, navigate, online, refreshPacks, activatePack, checkReadiness, refreshPlacesIndex } = useAppContext()
  const [webgpuSupported, setWebgpuSupported] = useState(false)
  const [webgpuNote, setWebgpuNote] = useState('Inspecting device capabilities…')
  const [provState, setProvState] = useState<ProvisioningCoordinatorState>(() => provisioningCoordinator.getState())
  const aiInstalled = isWebLlmInstalled()

  useEffect(() => {
    const unsub = provisioningCoordinator.subscribe((s) => setProvState({ ...s }))
    return unsub
  }, [])

  useEffect(() => {
    if (!open) return
    void detectWebGpuSupport().then((res) => {
      setWebgpuSupported(res.supported)
      setWebgpuNote(res.reason)
    })
  }, [open])

  if (!open) return null

  const { selection } = provState

  const startDownload = (profile: OfflinePackageProfile, withOptionalAi: boolean) => {
    const updated = provisioningCoordinator.updateSelection({
      region: 'ner-all',
      profile,
      includeConversationalAi: withOptionalAi && !aiInstalled,
      includeOfflineVoice: false,
      userConsented: true,
    })
    void updated
    void provisioningCoordinator
      .start({
        region: 'ner-all',
        profile,
        includeConversationalAi: withOptionalAi && !aiInstalled,
        includeOfflineVoice: false,
        userConsented: true,
      })
      .then(async (finalState) => {
        await refreshPacks()
        await refreshPlacesIndex()
        if (finalState.phase === 'READY' || finalState.phase === 'PARTIALLY_READY') {
          await activatePack('ner-all').catch(() => {})
        }
        await checkReadiness().catch(() => {})
      })
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="v5-setup-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
    >
      <div className="w-full max-w-xl rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-md)] overflow-hidden">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 id="v5-setup-title" className="text-[18px] font-semibold text-[var(--text-primary)]">
              Prepare RouteShield for offline travel
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
              Download maps, routing graphs, essential services, and emergency directories before entering zero-signal corridors.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close offline setup"
            onClick={onClose}
            className="rounded border border-[var(--border)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto px-5 py-4 space-y-4 text-[13px]">
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 space-y-1.5">
            <div className="flex items-center justify-between font-medium">
              <span className="inline-flex items-center gap-1.5">
                <MapIcon size={15} className="text-[var(--primary)]" />
                Coverage: All 8 Northeast States &amp; Siliguri Connector
              </span>
              <StatusTag tone="accent">71,129 edges</StatusTag>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Arunachal Pradesh, Assam, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim, Tripura, and NH-10/NH-27 connector.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 tabular-nums">
            <div className="rounded-md border border-[var(--border)] p-3">
              <div className="text-[12px] text-[var(--text-secondary)]">Essential Offline Setup</div>
              <div className="mt-0.5 text-[15px] font-semibold">~35 to 48 MB</div>
              <div className="text-[11px] text-[var(--text-secondary)]">8 states, 71,129 edges, 11,267 places, 112 &amp; classifier</div>
            </div>
            <div className="rounded-md border border-[var(--border)] p-3">
              <div className="text-[12px] text-[var(--text-secondary)]">Complete Offline AI</div>
              <div className="mt-0.5 text-[15px] font-semibold">+ ~785 MB</div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                {webgpuSupported ? 'ONNX Q4 model + WebGPU' : 'ONNX Q4 WASM + ~45 MB opt. voice'}
              </div>
            </div>
            <div className="rounded-md border border-[var(--border)] p-3">
              <div className="text-[12px] text-[var(--text-secondary)]">Available Device Storage</div>
              <div className="mt-0.5 text-[15px] font-semibold">{fmtMb(readiness?.availableBytes)}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">Explicit consent required</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
            <div className="rounded-md border border-[var(--border)] p-3 space-y-1">
              <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--status-safe)]">
                <CheckCircle2 size={14} /> Designed for offline use after verification
              </div>
              <p className="text-[var(--text-secondary)]">
                Vector maps, A* turn-by-turn navigation, automatic rerouting, SVG junction diagrams, nearby hospitals/fuel/repair/stay search, and 112/SEOC lookup.
              </p>
            </div>
            <div className="rounded-md border border-[var(--border)] p-3 space-y-1">
              <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--status-warning)]">
                <WifiOff size={14} /> Requires signal when needed
              </div>
              <p className="text-[var(--text-secondary)]">
                Dialing 112/phone numbers or SMS (cellular needed; GNSS alone cannot transmit), live weather updates, live road closures, and remote fleet sync.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label className="flex items-start gap-2.5 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[12px] cursor-pointer">
              <input
                type="checkbox"
                checked={selection.includeConversationalAi}
                disabled={aiInstalled}
                onChange={(e) => provisioningCoordinator.updateSelection({ includeConversationalAi: e.target.checked })}
                className="mt-0.5"
              />
              <div>
                <div className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <Cpu size={14} />
                  Include fine-tuned conversational ONNX Q4 model (~785 MB download)
                </div>
                <div className="mt-0.5 text-[var(--text-secondary)]">
                  {aiInstalled ? 'Already installed & verified on this browser.' : webgpuNote} Compact trained intent classifier + deterministic tool search remain active even without large AI weights.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-2.5 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[12px] cursor-pointer">
              <input
                type="checkbox"
                checked={false}
                disabled
                className="mt-0.5"
              />
              <div>
                <div className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <Volume2 size={14} />
                  Offline speech recognition pack (not available in browser)
                </div>
                <div className="mt-0.5 text-[var(--text-secondary)]">
                  Browser offline speech recognition is not verified or installable here. Use typed queries; local system voices may support spoken guidance.
                </div>
              </div>
            </label>
          </div>

          <div
            data-testid="provisioning-status-banner"
            className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 space-y-2 text-[12px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--text-primary)]">
                Setup state: {provState.phase}
              </span>
              <span className="tabular-nums text-[var(--text-secondary)]">{provState.percent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-[var(--border)]">
              <div
                className="h-full bg-[var(--route-primary)] transition-all duration-200"
                style={{ width: `${Math.max(4, provState.percent)}%` }}
              />
            </div>
            <div className="text-[var(--text-secondary)] flex items-center gap-1.5">
              <ShieldAlert size={14} />
              <span>{provState.message}</span>
            </div>
            {provState.error && (
              <div className="text-[var(--status-danger)]">{provState.error}</div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface-subtle)] px-5 py-3">
          <div className="flex flex-wrap gap-2">
            {provState.phase === 'PARTIALLY_READY' ? (
              <Button
                variant="primary"
                disabled={!online}
                onClick={() => void provisioningCoordinator.retryMissingResources()}
              >
                <Download size={15} /> Retry missing resources
              </Button>
            ) : provState.phase === 'DOWNLOADING' || provState.phase === 'RETRYING' ? (
              <Button variant="outline" onClick={() => provisioningCoordinator.pause()}>
                Pause setup
              </Button>
            ) : (
              <>
                <Button
                  variant="primary"
                  disabled={!online}
                  onClick={() => startDownload('maps_essential_services', false)}
                >
                  <HardDrive size={15} /> Essential offline setup
                </Button>
                <Button
                  variant="outline"
                  disabled={!online}
                  onClick={() => startDownload('complete_offline_package', true)}
                >
                  <Download size={15} /> Download complete offline travel package
                </Button>
                <Button
                  variant="outline"
                  disabled={!online}
                  onClick={() => startDownload('maps_only', false)}
                >
                  <MapIcon size={15} /> Maps only
                </Button>
                <Button
                  variant="outline"
                  onClick={onClose}
                >
                  Set up later
                </Button>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={() => {
                navigate('offline')
                onClose()
              }}
            >
              View queue &amp; regions
            </Button>
            <Button variant="ghost" onClick={onClose}>
              {provState.phase === 'DOWNLOADING' ? 'Minimize (runs in background)' : 'Close'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
