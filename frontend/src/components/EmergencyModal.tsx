import { useMemo, useState } from 'react'
import { AlertTriangle, Check, Copy, MapPin, Navigation, PhoneCall, ShieldAlert, X } from 'lucide-react'
import { useAppContext } from '../AppContext'
import { formatEmergencyLocationMessage, safeTelUri } from '../emergencyDirectory'
import { discoverServicesAlongRoute } from '../routeServiceDiscovery'
import { Button, StatusTag } from '../ui'

export function EmergencyModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const {
    gpsState,
    matchedState,
    placesIndex,
    emergencyDirectory,
    activeRouteEdges,
    routingWorkerClient,
    routeToCoordinates,
  } = useAppContext()

  const [categoryFilter, setCategoryFilter] = useState<'hospital' | 'police' | 'fire_station' | 'telephone'>('hospital')
  const [selectedState, setSelectedState] = useState<string>('Assam')
  const [copied, setCopied] = useState(false)

  const fix = matchedState ?? gpsState.latestFix
  const currentPos = fix ? { lon: fix.lon, lat: fix.lat } : null

  const nearbyServices = useMemo(() => {
    const subcats =
      categoryFilter === 'hospital'
        ? ['hospital', 'clinic', 'ambulance_station']
        : categoryFilter === 'telephone'
          ? ['telephone', 'emergency_phone']
          : [categoryFilter]
    return discoverServicesAlongRoute(
      placesIndex.getAll(),
      activeRouteEdges,
      routingWorkerClient.getLoadedIndex(),
      {
        subcategories: subcats,
        currentPos: currentPos ?? { lon: 91.7458, lat: 26.1445 },
        corridorHalfWidthM: 60_000,
        maxResults: 8,
      },
    )
  }, [activeRouteEdges, categoryFilter, currentPos, placesIndex, routingWorkerClient])

  if (!open) return null

  const smsText = formatEmergencyLocationMessage(
    gpsState.latestFix ?? (matchedState ? { lon: matchedState.lon, lat: matchedState.lat } : null),
    nearbyServices[0]?.place.district,
    nearbyServices[0]?.place.state ?? selectedState,
  )

  const handleCopyLocation = async () => {
    try {
      await navigator.clipboard.writeText(smsText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setCopied(false)
    }
  }

  const stateContacts = emergencyDirectory.states[selectedState] ?? []

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="emergency-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[var(--status-danger-border)] bg-[var(--surface)] shadow-[var(--shadow-md)]">
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--status-danger-bg)] px-5 py-3.5">
          <div className="flex items-center gap-2 text-[var(--status-danger)]">
            <ShieldAlert size={18} />
            <h2 id="emergency-modal-title" className="text-[17px] font-semibold">
              Emergency assistance &amp; verified contacts
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close emergency assistance"
            onClick={onClose}
            className="rounded border border-[var(--border)] bg-[var(--surface)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-[13px]">
          {/* Location & Copy SOS block */}
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <MapPin size={15} className="text-[var(--location-selected)]" />
                {gpsState.latestFix
                  ? `${gpsState.latestFix.lat.toFixed(5)}, ${gpsState.latestFix.lon.toFixed(5)} (±${Math.round(gpsState.latestFix.accuracyM)}m)`
                  : matchedState
                    ? `${matchedState.lat.toFixed(5)}, ${matchedState.lon.toFixed(5)} (last estimated ±${Math.round(matchedState.uncertaintyM)}m)`
                    : 'No GPS position fix available yet'}
              </span>
              <Button variant="outline" className="min-h-8 px-2.5 text-[12px]" onClick={() => void handleCopyLocation()}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied info' : 'Copy location SMS'}
              </Button>
            </div>
            <p className="font-mono text-[11px] text-[var(--text-secondary)] break-words">
              {smsText}
            </p>
          </div>

          {/* Official Helplines */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[14px] font-semibold">Official Emergency Numbers (Tap to Open Dialer)</h3>
              <label className="text-[12px] text-[var(--text-secondary)]">
                State directory:{' '}
                <select
                  value={selectedState}
                  onChange={(e) => setSelectedState(e.target.value)}
                  className="ml-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-[12px] text-[var(--text-primary)]"
                >
                  {Object.keys(emergencyDirectory.states).map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[...emergencyDirectory.national, ...stateContacts].map((item) => (
                <a
                  key={item.id}
                  href={safeTelUri(item.number)}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left hover:bg-[var(--surface-subtle)] no-underline"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold text-[var(--text-primary)] truncate">{item.label}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">{item.authority}</div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--status-danger-bg)] px-2 py-1 font-mono text-[12px] font-semibold text-[var(--status-danger)] tabular-nums">
                    <PhoneCall size={12} /> {item.number}
                  </span>
                </a>
              ))}
            </div>
          </div>

          {/* Nearby Mapped Essential Facilities */}
          <div className="space-y-2 border-t border-[var(--border)] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[14px] font-semibold">Nearby Mapped Emergency Facilities</h3>
              <div className="flex flex-wrap gap-1">
                {([
                  ['hospital', 'Hospitals'],
                  ['police', 'Police'],
                  ['fire_station', 'Fire'],
                  ['telephone', 'Telephones'],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCategoryFilter(id)}
                    className={
                      categoryFilter === id
                        ? 'rounded bg-[var(--primary-btn-bg)] px-2.5 py-1 text-[12px] font-medium text-[var(--primary-text)]'
                        : 'rounded border border-[var(--border)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)]'
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {nearbyServices.length === 0 ? (
              <p className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[12px] text-[var(--text-secondary)]">
                No matching facility was found in the downloaded offline database around this area.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-md border border-[var(--border)]">
                {nearbyServices.map((svc) => (
                  <li key={svc.place.placeId} className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-[12px]">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--text-primary)] truncate">
                          {svc.place.name || svc.place.subcategory.replace(/_/g, ' ')}
                        </span>
                        <StatusTag tone={svc.reachability === 'road_verified' ? 'safe' : svc.reachability === 'unreachable_no_road' ? 'danger' : 'neutral'}>
                          {svc.reachability === 'road_verified'
                            ? `${((svc.roadTravelDistanceM ?? 0) / 1000).toFixed(1)} km road`
                            : svc.reachability === 'unreachable_no_road'
                              ? 'Unreachable by road'
                              : `${(svc.straightLineFromCurrentM / 1000).toFixed(1)} km direct`}
                        </StatusTag>
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {[svc.place.district, svc.place.state, svc.place.phone ? `Phone: ${svc.place.phone}` : 'Phone not recorded'].filter(Boolean).join(', ')}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {svc.place.phone && (
                        <a
                          href={safeTelUri(svc.place.phone)}
                          className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border)] px-2 text-[11px] font-medium text-[var(--text-primary)] no-underline hover:bg-[var(--surface-subtle)]"
                        >
                          <PhoneCall size={12} /> Call
                        </a>
                      )}
                      <Button
                        variant="outline"
                        className="min-h-8 px-2.5 text-[11px]"
                        onClick={() => {
                          void routeToCoordinates(
                            { lon: svc.place.lon, lat: svc.place.lat },
                            svc.place.name || 'Emergency facility',
                            'emergency',
                          )
                          onClose()
                        }}
                      >
                        <Navigation size={12} /> Route
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-start gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-3 text-[11px] text-[var(--status-warning)]">
            <AlertTriangle size={15} className="shrink-0 mt-0.5" />
            <span>
              {emergencyDirectory.disclaimer} Dataset: © OpenStreetMap contributors / official NDMA/MHA helplines.
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
