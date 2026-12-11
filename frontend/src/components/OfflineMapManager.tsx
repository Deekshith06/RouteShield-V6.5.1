import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { useAppContext } from '../AppContext'
import { offlineDownloadManager } from '../offlineDownloadManager'
import { getSnapToFixAvailability } from '../snapToFix'
import { Button, cn, StatusTag } from '../ui'

const FALLBACK_REGIONS = [
  { id: 'ner-all', name: 'All 8 Northeast States (Unified Graph)', states: ['Arunachal Pradesh', 'Assam', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Sikkim', 'Tripura'], description: 'Complete 71,129-edge network including Sikkim and Siliguri NH-10/NH-27 connector.' },
  { id: 'ner-central-corridor', name: 'Central NER Corridor', states: ['Assam', 'Meghalaya', 'Manipur', 'Mizoram', 'Nagaland', 'Tripura'], description: 'Guwahati, Shillong, Silchar, Dimapur, Kohima, Imphal, and Aizawl trunk highways.' },
  { id: 'arunachal-pradesh', name: 'Arunachal Pradesh', states: ['Arunachal Pradesh'], description: 'Arunachal Pradesh highway and mountain corridor pack.' },
  { id: 'assam', name: 'Assam', states: ['Assam'], description: 'Brahmaputra and Barak Valley corridors (Guwahati, Silchar, Dibrugarh).' },
  { id: 'manipur', name: 'Manipur', states: ['Manipur'], description: 'Imphal basin and NH-2 / NH-37 approach corridors.' },
  { id: 'meghalaya', name: 'Meghalaya', states: ['Meghalaya'], description: 'Shillong plateau and NH-6 hillside corridors.' },
  { id: 'mizoram', name: 'Mizoram', states: ['Mizoram'], description: 'Aizawl north and south corridor roads.' },
  { id: 'nagaland', name: 'Nagaland', states: ['Nagaland'], description: 'Dimapur and Kohima highway and district connectors.' },
  { id: 'sikkim', name: 'Sikkim', states: ['Sikkim'], description: 'Gangtok and NH-10 corridor pack.' },
  { id: 'tripura', name: 'Tripura', states: ['Tripura'], description: 'Agartala and NH-8 corridor roads.' },
]

const STATE_MAP_NODES: Array<{ id: string; label: string; x: number; y: number; w: number; h: number }> = [
  { id: 'sikkim', label: 'Sikkim', x: 18, y: 66, w: 46, h: 36 },
  { id: 'arunachal-pradesh', label: 'Arunachal Pradesh', x: 136, y: 18, w: 132, h: 46 },
  { id: 'assam', label: 'Assam', x: 86, y: 74, w: 126, h: 42 },
  { id: 'meghalaya', label: 'Meghalaya', x: 96, y: 124, w: 80, h: 28 },
  { id: 'nagaland', label: 'Nagaland', x: 222, y: 76, w: 62, h: 38 },
  { id: 'manipur', label: 'Manipur', x: 218, y: 122, w: 62, h: 40 },
  { id: 'tripura', label: 'Tripura', x: 120, y: 162, w: 56, h: 36 },
  { id: 'mizoram', label: 'Mizoram', x: 184, y: 162, w: 56, h: 42 },
]

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'Unavailable'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function OfflineMapManager({ onOpenSetup }: { onOpenSetup?: () => void }) {
  const {
    regions,
    storedPacks,
    loadedRegion,
    downloadJobs,
    activatePack,
    removePack,
    readiness,
    checkReadiness,
    online,
    computeActiveOfflineRoute,
  } = useAppContext()

  const [confirmAllOpen, setConfirmAllOpen] = useState(false)
  const [wifiRecommended, setWifiRecommended] = useState(true)
  const [checkingReadiness, setCheckingReadiness] = useState(false)
  const [actionMsg, setActionMsg] = useState('')
  const [filterMode, setFilterMode] = useState<'all' | 'installed' | 'available' | 'updates'>('all')
  const [selectedStateId, setSelectedStateId] = useState<string | null>(null)
  const snapGate = useMemo(() => getSnapToFixAvailability(), [])

  const regionCatalog = useMemo(() => {
    if (regions.length > 0) return regions
    return FALLBACK_REGIONS.map((r) => ({ ...r, bounds: [88, 21.9, 97.5, 29.5] as [number, number, number, number], hubs: [] }))
  }, [regions])

  const storedMap = useMemo(() => {
    const m = new Map<string, (typeof storedPacks)[number]>()
    for (const p of storedPacks) m.set(p.region, p)
    return m
  }, [storedPacks])

  const jobMap = useMemo(() => {
    const m = new Map<string, (typeof downloadJobs)[number]>()
    for (const j of downloadJobs) m.set(j.region, j)
    return m
  }, [downloadJobs])

  const totalInstalledBytes = useMemo(
    () => storedPacks.reduce((acc, p) => acc + (p.downloadedBytes ?? p.estimatedBytes ?? 0), 0),
    [storedPacks],
  )

  const staleCount = useMemo(
    () =>
      storedPacks.filter(
        (p) => Number.isFinite(Date.parse(p.validUntil)) && Date.parse(p.validUntil) <= Date.now(),
      ).length,
    [storedPacks],
  )

  const filteredCatalog = useMemo(() => {
    return regionCatalog.filter((reg) => {
      if (selectedStateId && reg.id !== selectedStateId && reg.id !== 'ner-all' && reg.id !== 'ner-central-corridor') {
        return false
      }
      const installed = storedMap.get(reg.id)
      const isStale =
        installed &&
        Number.isFinite(Date.parse(installed.validUntil)) &&
        Date.parse(installed.validUntil) <= Date.now()
      if (filterMode === 'installed') return Boolean(installed)
      if (filterMode === 'available') return !installed
      if (filterMode === 'updates') return Boolean(isStale)
      return true
    })
  }, [filterMode, regionCatalog, selectedStateId, storedMap])

  const allPackInstalled = storedMap.get('ner-all')

  const handleConfirmDownloadAll = () => {
    setConfirmAllOpen(false)
    setActionMsg('')
    void offlineDownloadManager
      .startOrResume('ner-all', {
        profile: 'maps_essential_services',
        requireEssentialPlaces: true,
      })
      .catch((err) => {
        const paused = offlineDownloadManager.getJob('ner-all')?.status === 'paused'
        if (paused || (err instanceof Error && err.name === 'AbortError')) return
        setActionMsg(err instanceof Error ? err.message : 'Download paused or interrupted')
      })
  }

  const handleCheckReadiness = async () => {
    setCheckingReadiness(true)
    try {
      await checkReadiness()
    } finally {
      setCheckingReadiness(false)
    }
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--background)]">
      {/* Primary Top Header & Download All Action */}
      <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-4 md:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight">Offline maps</h1>
            <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
              Regional map library and local routing graphs for zero-signal corridors. Removing map packs never deletes personal tracks or saved incident reports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenSetup && (
              <Button variant="outline" onClick={onOpenSetup}>
                Offline setup assistant
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => void handleCheckReadiness()}
              disabled={checkingReadiness}
            >
              <ShieldCheck size={15} />
              {checkingReadiness ? 'Checking...' : 'Check offline readiness'}
            </Button>
            <Button
              variant="primary"
              onClick={() => setConfirmAllOpen(true)}
              disabled={!online && !jobMap.get('ner-all')}
            >
              <Download size={15} />
              Download all Northeast maps
            </Button>
          </div>
        </div>
      </div>

      {/* Compact Instrument Summary Strip */}
      <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto grid max-w-7xl grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)]">
          <div className="px-4 py-3 md:px-6">
            <div className="text-[12px] text-[var(--text-secondary)]">Active offline router</div>
            <div data-testid="active-pack" className="mt-0.5 text-[13px] font-semibold leading-snug">
              Downloaded Packs (SHA-256 Verified), Active: {loadedRegion || 'none'}
            </div>
          </div>
          <div className="px-4 py-3 tabular-nums">
            <div className="text-[12px] text-[var(--text-secondary)]">Installed storage</div>
            <div className="mt-0.5 text-[14px] font-semibold">
              {storedPacks.length} pack(s), {formatBytes(totalInstalledBytes)}
            </div>
          </div>
          <div className="px-4 py-3 tabular-nums">
            <div className="text-[12px] text-[var(--text-secondary)]">Available device quota</div>
            <div className="mt-0.5 text-[14px] font-semibold">
              {formatBytes(readiness?.availableBytes)}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <div>
              <div className="text-[12px] text-[var(--text-secondary)]">Readiness status</div>
              <div className="mt-0.5 text-[13px] font-semibold">
                {readiness ? readiness.headline : 'Run check to verify'}
              </div>
            </div>
            {loadedRegion && (
              <Button variant="outline" className="min-h-8 px-2.5 text-[12px]" onClick={() => void computeActiveOfflineRoute()}>
                Verify route offline
              </Button>
            )}
          </div>
        </div>
      </div>

      {actionMsg && (
        <div
          role="alert"
          className="mx-4 mt-3 md:mx-6 rounded border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-[13px] text-[var(--status-danger)]"
        >
          {actionMsg}
        </div>
      )}

      {/* Split Workspace: Coverage Map + Queue + Readiness (Left) | Regional Library Table (Right) */}
      <div className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 lg:grid-cols-12">
        {/* Left Pane: Region Picker Map, Active Download Queue, Readiness Verification */}
        <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[var(--border)] bg-[var(--surface)] p-4 md:p-6 space-y-5">
          {/* Interactive State Region Map Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold">Select state coverage</h2>
              {selectedStateId && (
                <button
                  type="button"
                  onClick={() => setSelectedStateId(null)}
                  className="text-[12px] font-medium text-[var(--primary)] hover:underline"
                >
                  Show all regions
                </button>
              )}
            </div>
            <div className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <svg viewBox="0 0 300 218" className="w-full h-auto" role="img" aria-label="Northeast India state coverage selector">
                <path
                  d="M 41 84 L 120 94 L 195 92 L 245 100 L 245 142 L 210 180 L 148 178"
                  fill="none"
                  stroke="var(--route-primary)"
                  strokeWidth="1.75"
                  strokeDasharray="4 3"
                  opacity="0.55"
                />
                {STATE_MAP_NODES.map((node) => {
                  const installed = storedMap.has(node.id)
                  const selected = selectedStateId === node.id
                  return (
                    <g
                      key={node.id}
                      onClick={() => setSelectedStateId(selected ? null : node.id)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={node.x}
                        y={node.y}
                        width={node.w}
                        height={node.h}
                        rx="5"
                        fill={
                          selected
                            ? 'var(--route-primary-tint)'
                            : installed
                              ? 'var(--status-safe-bg)'
                              : 'var(--surface)'
                        }
                        stroke={
                          selected
                            ? 'var(--route-primary)'
                            : installed
                              ? 'var(--status-safe)'
                              : 'var(--border-strong)'
                        }
                        strokeWidth={selected ? '2' : '1'}
                      />
                      <text
                        x={node.x + node.w / 2}
                        y={node.y + node.h / 2 + 3}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight={selected || installed ? '600' : '500'}
                        fill="var(--text-primary)"
                      >
                        {node.label}
                      </text>
                    </g>
                  )
                })}
              </svg>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                <span>Click a state to filter packs. Dashed line shows primary NH-27/NH-29 trunk spine.</span>
                <span>Green border = installed</span>
              </div>
            </div>
          </div>

          {/* Active & Resumable Download Queue */}
          {downloadJobs.length > 0 && (
            <section aria-label="Download queue" className="border-t border-[var(--border)] pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-semibold">Download queue</h2>
                <span className="text-[12px] text-[var(--text-secondary)]">
                  Resumable, rate-limit aware
                </span>
              </div>
              <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-md">
                {downloadJobs.map((job) => (
                  <div key={job.region} className="p-3 space-y-2 bg-[var(--surface-subtle)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[13px] font-semibold">{job.region}</span>
                        <span className="ml-2 text-[12px] text-[var(--text-secondary)] tabular-nums">
                          {job.doneTiles}/{job.totalTiles} tiles, {formatBytes(job.downloadedBytes)} /{' '}
                          {job.totalBytes > 0 ? formatBytes(job.totalBytes) : 'calculating'} ({job.percent}%)
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {job.status === 'completed' ? (
                          <>
                            <StatusTag tone="safe">Completed</StatusTag>
                            <Button
                              variant="ghost"
                              className="min-h-8 px-2 text-[12px]"
                              onClick={() => void offlineDownloadManager.cancel(job.region)}
                            >
                              Dismiss
                            </Button>
                          </>
                        ) : (
                          <>
                            {job.status === 'downloading' || job.status === 'waiting_retry' ? (
                              <Button
                                variant="outline"
                                className="min-h-8 px-2 text-[12px]"
                                onClick={() => offlineDownloadManager.pause(job.region)}
                              >
                                <Pause size={13} /> Pause
                              </Button>
                            ) : (
                              <Button
                                variant="primary"
                                className="min-h-8 px-2 text-[12px]"
                                onClick={() => void offlineDownloadManager.startOrResume(job.region)}
                              >
                                <Play size={13} /> {job.status === 'failed' ? 'Retry' : 'Resume'}
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              className="min-h-8 px-2 text-[12px]"
                              onClick={() => void offlineDownloadManager.cancel(job.region)}
                            >
                              <X size={13} /> Cancel
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded bg-[var(--border)]">
                      <div
                        className="h-full w-full origin-left bg-[var(--route-primary)] transition-transform duration-200 ease-[var(--ease-unslop)]"
                        style={{ transform: `scaleX(${Math.max(0.02, job.percent / 100)})` }}
                      />
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)]">
                      {job.error ? <span className="text-[var(--status-danger)]">{job.error}</span> : job.message}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Offline Readiness Verification */}
          {readiness && (
            <section aria-label="Offline readiness summary" className="border-t border-[var(--border)] pt-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold">Offline readiness verification</h2>
                <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                  Hazard snapshot:{' '}
                  {readiness.cachedHazardAgeMinutes !== null ? `${readiness.cachedHazardAgeMinutes} min ago` : 'Not cached'}
                </span>
              </div>
              <div className="divide-y divide-[var(--border)] rounded-md border border-[var(--border)]">
                {readiness.checks.map((chk) => (
                  <div key={chk.label} className="flex items-start gap-2.5 px-3 py-2 text-[12px]">
                    {chk.ok ? (
                      <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[var(--status-safe)]" />
                    ) : (
                      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[var(--status-warning)]" />
                    )}
                    <div>
                      <div className="font-semibold text-[var(--text-primary)]">{chk.label}</div>
                      <div className="text-[var(--text-secondary)]">{chk.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
              {readiness.partialResourcesMissing.length > 0 && (
                <div className="rounded border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-2.5 text-[12px] space-y-2">
                  <div className="font-semibold text-[var(--status-warning)]">
                    Partial install — missing resources: {readiness.partialResourcesMissing.join(', ')}
                  </div>
                  <Button
                    variant="outline"
                    className="min-h-8 px-2.5 text-[12px]"
                    disabled={!online}
                    onClick={async () => {
                      const { provisioningCoordinator } = await import('../provisioningCoordinator')
                      await provisioningCoordinator.retryMissingResources()
                      await checkReadiness()
                    }}
                  >
                    <RefreshCw size={13} /> Retry missing resources only
                  </Button>
                </div>
              )}
              <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                {readiness.storagePersisted === true
                  ? 'Persistent browser storage granted (reduced eviction risk, subject to OS disk limits).'
                  : 'Browser storage persistence is not guaranteed under critical disk pressure.'}{' '}
                Camera Snap-to-Fix: {snapGate.reasonCode}.
              </p>
            </section>
          )}
        </div>

        {/* Right Pane: Tabular Region Map Library */}
        <div className="lg:col-span-7 p-4 md:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold">Regions &amp; packages</h2>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Unified Northeast pack covers all 8 states; state packs allow smaller downloads.
              </p>
            </div>
            <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface)] p-0.5 text-[12px]">
              {([
                ['all', `All (${regionCatalog.length})`],
                ['installed', `Installed (${storedPacks.length})`],
                ['available', 'Available'],
                ['updates', `Updates (${staleCount})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterMode(key)}
                  className={cn(
                    'rounded px-2.5 py-1 font-medium',
                    filterMode === key
                      ? 'bg-[var(--primary-btn-bg)] text-[var(--primary-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--surface)]">
            {filteredCatalog.map((reg) => {
              const installed = storedMap.get(reg.id)
              const activeJob = jobMap.get(reg.id)
              const isLoaded = loadedRegion === reg.id
              const isStale =
                installed &&
                Number.isFinite(Date.parse(installed.validUntil)) &&
                Date.parse(installed.validUntil) <= Date.now()
              return (
                <div
                  key={reg.id}
                  data-testid={`region-row-${reg.id}`}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-semibold text-[var(--text-primary)]">{reg.name}</span>
                      {isLoaded && <StatusTag tone="accent">Active in router</StatusTag>}
                      {installed && !isLoaded && <StatusTag tone="safe">Installed</StatusTag>}
                      {isStale && <StatusTag tone="warning">Update recommended</StatusTag>}
                    </div>
                    <p className="text-[12px] text-[var(--text-secondary)]">{reg.description}</p>
                    {installed && (
                      <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                        {installed.edgeCount.toLocaleString()} edges, {installed.tileCount} tiles, gen{' '}
                        {installed.generation}, rev {installed.revision},{' '}
                        {formatBytes(installed.downloadedBytes ?? installed.estimatedBytes)}
                        {installed.installedProfile && (
                          <span className="ml-1.5 font-medium text-[var(--text-primary)]">
                            · {installed.installedProfile.replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {installed && !isLoaded && (
                      <Button variant="outline" onClick={() => void activatePack(reg.id)}>
                        Load for routing
                      </Button>
                    )}
                    {!activeJob || activeJob.status === 'completed' || activeJob.status === 'failed' ? (
                      <Button
                        variant={installed ? 'outline' : 'primary'}
                        onClick={() => void offlineDownloadManager.startOrResume(reg.id).catch(() => {})}
                      >
                        {installed ? <RefreshCw size={14} /> : <Download size={14} />}
                        {installed ? 'Update' : 'Download'}
                      </Button>
                    ) : (
                      <span className="text-[12px] font-semibold text-[var(--primary)] tabular-nums">
                        {activeJob.percent}%
                      </span>
                    )}
                    {installed && (
                      <Button
                        variant="danger"
                        aria-label={`Remove ${reg.name}`}
                        onClick={() => void removePack(reg.id)}
                      >
                        <Trash2 size={14} />
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
            {filteredCatalog.length === 0 && (
              <div className="px-4 py-8 text-center text-[13px] text-[var(--text-secondary)]">
                No region packs match the selected filter.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation Dialog for Download All Northeast Maps */}
      {confirmAllOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dl-all-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-md)] space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
              <div className="flex items-center gap-2">
                <HardDrive size={18} className="text-[var(--primary)]" />
                <h2 id="dl-all-title" className="text-[17px] font-semibold">
                  Download all Northeast maps
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close confirmation"
                onClick={() => setConfirmAllOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border)]"
              >
                <X size={16} />
              </button>
            </div>

            <div className="divide-y divide-[var(--border)] rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-3 text-[13px] tabular-nums">
              <div className="flex justify-between py-2">
                <span className="text-[var(--text-secondary)]">Coverage</span>
                <span className="font-medium">All 8 NER states + NH-10/NH-27</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[var(--text-secondary)]">Estimated download</span>
                <span className="font-medium">~25 to 40 MB (graph, tiles, index)</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[var(--text-secondary)]">Browser quota free</span>
                <span className="font-medium">{formatBytes(readiness?.availableBytes)}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[var(--text-secondary)]">Currently installed</span>
                <span className="font-medium">
                  {allPackInstalled
                    ? `gen ${allPackInstalled.generation} (${allPackInstalled.edgeCount.toLocaleString()} edges)`
                    : `${storedPacks.length} regional pack(s)`}
                </span>
              </div>
            </div>

            <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={wifiRecommended}
                onChange={(e) => setWifiRecommended(e.target.checked)}
              />
              Prefer Wi-Fi or unmetered connection (supports pause and resume)
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setConfirmAllOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={handleConfirmDownloadAll}>
                Start download
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
