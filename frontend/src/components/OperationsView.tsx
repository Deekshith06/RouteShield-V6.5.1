import { useEffect, useState, type FormEvent } from 'react'
import { Lock, Radio, Shield, TriangleAlert } from 'lucide-react'
import { useAppContext } from '../AppContext'
import { reconcileIncident } from '../api'
import { Button, cn, StatusTag } from '../ui'
import { LocationAndTrackingView } from './LocationAndTrackingView'
import { RouteSheet } from './RouteSheet'

type OpsTab =
  | 'overview'
  | 'fleet'
  | 'conditions'
  | 'routes'
  | 'review'
  | 'districts'
  | 'commodity'
  | 'evidence'

const formatDuration = (seconds: number) => {
  const m = Math.round(seconds / 60)
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

export function OperationsView() {
  const {
    status,
    route,
    fleet,
    districts,
    recommendations,
    metrics,
    authSession,
    login,
    logout,
    incidentQueue,
    refreshIncidentQueue,
    layers,
    setLayers,
    scenario,
    setScenario,
    rain,
    setRain,
  } = useAppContext()

  const [tab, setTab] = useState<OpsTab>('overview')
  const [authUser, setAuthUser] = useState('')
  const [authPass, setAuthPass] = useState('')
  const [authError, setAuthError] = useState('')
  const [districtFilter, setDistrictFilter] = useState('')

  useEffect(() => {
    if (authSession) {
      void refreshIncidentQueue()
    }
  }, [authSession, refreshIncidentQueue])

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault()
    setAuthError('')
    try {
      await login(authUser.trim(), authPass)
      setAuthPass('')
      await refreshIncidentQueue()
    } catch {
      setAuthError('Authentication failed or account suspended.')
    }
  }

  const delay = route ? route.detour.eta_sec - route.fastest.eta_sec : null
  const filteredDistricts = districts.filter(
    (d) => !districtFilter.trim() || d.district.toLowerCase().includes(districtFilter.trim().toLowerCase()),
  )

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--background)]">
      {/* Compact Operations Top Summary Strip (Concept B) */}
      <div className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-6 border-b border-[var(--border)]">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight">Operations workbench</h1>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Corridor telemetry, district accessibility, hazard simulation, and RBAC incident review
            </p>
          </div>
          {authSession ? (
            <div className="flex items-center gap-2 text-[12px]">
              <StatusTag tone="safe">
                {authSession.username} ({authSession.role})
              </StatusTag>
              <Button variant="outline" className="min-h-8 px-2.5 text-[12px]" onClick={() => void logout()}>
                Sign out
              </Button>
            </div>
          ) : (
            <StatusTag tone="neutral">
              <Lock size={12} /> Operator sign-in required for review &amp; live devices
            </StatusTag>
          )}
        </div>

        <div className="mx-auto grid max-w-7xl grid-cols-2 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-[var(--border)] tabular-nums">
          <div className="px-4 py-2.5 md:px-6">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <span>Active fleet</span>
              <span className="font-semibold text-[var(--status-warning)]">SIMULATED</span>
            </div>
            <div className="mt-0.5 text-[18px] font-semibold">
              {fleet.status === 'live' ? fleet.frame?.vehicles.length ?? 'N/A' : 'N/A'}
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[11px] text-[var(--text-secondary)]">Closed road edges</div>
            <div className="mt-0.5 text-[18px] font-semibold text-[var(--status-danger)]">
              {status?.closed_edges.toLocaleString() ?? 'N/A'}
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[11px] text-[var(--text-secondary)]">Caution corridors</div>
            <div className="mt-0.5 text-[18px] font-semibold text-[var(--status-warning)]">
              {status?.elevated_edges.toLocaleString() ?? 'N/A'}
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[11px] text-[var(--text-secondary)]">Scored edges</div>
            <div className="mt-0.5 text-[18px] font-semibold">
              {status ? `${status.scored_edges.toLocaleString()} / ${status.edges.toLocaleString()}` : 'N/A'}
            </div>
          </div>
          <div className="col-span-2 md:col-span-1 px-4 py-2.5">
            <div className="text-[11px] text-[var(--text-secondary)]">Weather &amp; detour delta</div>
            <div className="mt-0.5 text-[15px] font-semibold">
              {status?.weather_fresh ? 'Current' : 'Stale'} ({delay === null ? 'N/A' : `+${formatDuration(Math.max(0, delay))}`})
            </div>
          </div>
        </div>
      </div>

      {/* Workbench Split Body: Left Task Rail (Desktop) / Top Tabs (Mobile) + Active Tool Pane */}
      <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col md:flex-row overflow-hidden">
        <div
          role="tablist"
          aria-label="Operations tools"
          className="flex md:w-56 shrink-0 md:flex-col gap-1 overflow-x-auto border-b md:border-b-0 md:border-r border-[var(--border)] bg-[var(--surface)] p-2 md:p-3"
        >
          {([
            ['overview', 'Overview'],
            ['fleet', 'Fleet'],
            ['conditions', 'Road conditions'],
            ['routes', 'Route planning'],
            ['review', 'Incident review'],
            ['districts', 'District accessibility'],
            ['commodity', 'Commodity allocation'],
            ['evidence', 'Research evidence'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'shrink-0 rounded-md px-3 py-2 text-left text-[13px] font-medium transition-colors',
                tab === id
                  ? 'bg-[var(--primary-btn-bg)] text-[var(--primary-text)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="min-w-0 flex-1 overflow-y-auto bg-[var(--surface)]">
          {/* 1. OVERVIEW (Hairline Split Table + Live Alert Feed) */}
          {tab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 min-h-full">
              <div className="lg:col-span-6 border-b lg:border-b-0 lg:border-r border-[var(--border)] p-4 md:p-6 space-y-3">
                <h2 className="text-[16px] font-semibold">Network telemetry summary</h2>
                <div className="divide-y divide-[var(--border)] border-y border-[var(--border)] text-[13px] tabular-nums">
                  <div className="flex justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">
                      Active fleet <small className="ml-1 font-semibold text-[var(--status-warning)]">SIMULATED</small>
                    </span>
                    <span className="font-semibold">
                      {fleet.status === 'live' ? fleet.frame?.vehicles.length ?? 'N/A' : 'N/A'}
                    </span>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">Closed road edges</span>
                    <span className="font-semibold">{status?.closed_edges.toLocaleString() ?? 'N/A'}</span>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">Caution-risk edges</span>
                    <span className="font-semibold">{status?.elevated_edges.toLocaleString() ?? 'N/A'}</span>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">Scored road edges</span>
                    <span className="font-semibold">
                      {status ? `${status.scored_edges.toLocaleString()} / ${status.edges.toLocaleString()}` : 'N/A'}
                    </span>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">Weather freshness</span>
                    <span className="font-semibold">
                      {status?.weather_fresh ? 'Current' : 'Unavailable / Stale'}
                    </span>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">Detour delta</span>
                    <span className="font-semibold">
                      {delay === null ? 'N/A' : `+${formatDuration(Math.max(0, delay))}`}
                    </span>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 p-4 md:p-6 space-y-3">
                <div className="flex items-center gap-2">
                  <Radio size={16} className="text-[var(--primary)]" />
                  <h2 className="text-[16px] font-semibold">Geofence alerts</h2>
                </div>
                <div className="alert-list divide-y divide-[var(--border)] border-y border-[var(--border)]" tabIndex={0} role="region" aria-label="Geofence alerts list">
                  {fleet.frame?.alerts.map((alert) => (
                    <div key={alert.id} className="flex items-start gap-2.5 py-2.5 text-[12px]">
                      <TriangleAlert
                        size={15}
                        className={cn('mt-0.5 shrink-0', alert.blocked ? 'text-[var(--status-danger)]' : 'text-[var(--status-warning)]')}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{alert.code}</span>
                          <time dateTime={alert.time} className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                            {new Date(alert.time).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                          </time>
                        </div>
                        <div className="text-[var(--text-secondary)] tabular-nums">
                          {alert.blocked ? 'Road closure' : 'Caution hazard'} ({(alert.distance_m / 1000).toFixed(2)} km)
                        </div>
                      </div>
                    </div>
                  ))}
                  {!fleet.frame?.alerts.length && (
                    <p className="py-6 text-[13px] text-[var(--text-secondary)]">No geofence alerts received.</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 2. FLEET */}
          {tab === 'fleet' && <LocationAndTrackingView initialTab="tracking" />}

          {/* 3. ROAD CONDITIONS */}
          {tab === 'conditions' && (
            <div className="p-4 md:p-6 space-y-5 max-w-2xl">
              <div>
                <h2 className="text-[16px] font-semibold">Map layers &amp; hydrological scenario</h2>
                <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                  Toggle corridor risk overlays or adjust simulated 24-hour precipitation.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {([
                  ['risk', 'Hazard risk layer'],
                  ['flood', 'Discharge flood index'],
                  ['incidents', 'Operator reports'],
                  ['historical', 'Historical NASA COOLR'],
                ] as const).map(([key, label]) => (
                  <Button
                    key={key}
                    variant={layers[key] ? 'primary' : 'outline'}
                    aria-pressed={layers[key]}
                    onClick={() => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <div className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-4 space-y-2.5 text-[13px]">
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={scenario && status?.scenario_available === true}
                    disabled={status?.scenario_available !== true}
                    onChange={(e) => setScenario(e.target.checked)}
                  />
                  Simulate 24-hour extreme rainfall ({rain} mm)
                </label>
                <input
                  type="range"
                  min={0}
                  max={250}
                  value={rain}
                  disabled={!scenario || status?.scenario_available !== true}
                  onChange={(e) => setRain(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            </div>
          )}

          {/* 4. ROUTE PLANNING */}
          {tab === 'routes' && (
            <div className="max-w-md border-r border-[var(--border)] min-h-full">
              <RouteSheet />
            </div>
          )}

          {/* 5. INCIDENT REVIEW */}
          {tab === 'review' && (
            <div className="p-4 md:p-6 space-y-4">
              <h2 className="text-[16px] font-semibold">Operator RBAC &amp; incident reconciliation</h2>
              {!authSession ? (
                <form className="max-w-sm space-y-3 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-4" onSubmit={(e) => void handleLogin(e)}>
                  <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                    Operator username
                    <input
                      type="text"
                      value={authUser}
                      onChange={(e) => setAuthUser(e.target.value)}
                      placeholder="e.g. reviewer"
                      className="mt-1 h-9 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[13px]"
                    />
                  </label>
                  <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                    Password
                    <input
                      type="password"
                      value={authPass}
                      onChange={(e) => setAuthPass(e.target.value)}
                      className="mt-1 h-9 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[13px]"
                    />
                  </label>
                  {authError && <p className="text-[12px] text-[var(--status-danger)]">{authError}</p>}
                  <Button type="submit" variant="primary">
                    Sign in to review incidents
                  </Button>
                </form>
              ) : (
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-[13px] text-[var(--text-secondary)]">
                      Showing up to 200 recent field reports
                    </span>
                    <Button variant="outline" onClick={() => void refreshIncidentQueue()}>
                      Refresh queue
                    </Button>
                  </div>
                  <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-md max-h-[28rem] overflow-y-auto" tabIndex={0}>
                    {incidentQueue.map((item) => (
                      <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[13px]">
                        <div>
                          <div className="font-semibold">
                            {item.incident_type}, severity {item.severity} ({item.passability})
                          </div>
                          <div className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                            {item.lat.toFixed(4)}, {item.lon.toFixed(4)} ({item.location_source},{' '}
                            {item.verified ? 'Verified' : item.needs_road_review ? 'Needs road review' : 'Pending'})
                          </div>
                        </div>
                        {!item.resolved && (
                          <div className="flex gap-2">
                            <Button
                              variant="outline"
                              onClick={() =>
                                void reconcileIncident(authSession.access_token, item.id, {
                                  verified: true,
                                  needs_road_review: false,
                                  note: 'Verified via console',
                                }).then(() => refreshIncidentQueue())
                              }
                            >
                              Verify
                            </Button>
                            <Button
                              variant="primary"
                              onClick={() =>
                                void reconcileIncident(authSession.access_token, item.id, {
                                  resolved: true,
                                  note: 'Cleared via console',
                                }).then(() => refreshIncidentQueue())
                              }
                            >
                              Resolve
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                    {incidentQueue.length === 0 && (
                      <p className="py-6 text-center text-[13px] text-[var(--text-secondary)]">No incidents in queue.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 6. DISTRICT ACCESSIBILITY */}
          {tab === 'districts' && (
            <div className="p-4 md:p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[16px] font-semibold">District connectivity ({filteredDistricts.length})</h2>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Share of mapped corridor length with two-way hub accessibility across Northeast India.
                  </p>
                </div>
                <input
                  type="search"
                  value={districtFilter}
                  onChange={(e) => setDistrictFilter(e.target.value)}
                  placeholder="Filter district"
                  aria-label="Filter districts"
                  className="h-8 w-52 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[12px]"
                />
              </div>
              <div className="district-list max-h-[34rem] border-y border-[var(--border)]" tabIndex={0} role="region" aria-label="District connectivity list">
                {filteredDistricts.map((d) => (
                  <div key={d.district_id} className="district" title={`${d.mapped_km} mapped km`}>
                    <div>
                      <span>{d.district}</span>
                      <strong>{d.percent}%</strong>
                    </div>
                    <meter min={0} max={100} value={d.percent} aria-label={d.district} />
                  </div>
                ))}
                {!filteredDistricts.length && (
                  <p className="py-6 text-[13px] text-[var(--text-secondary)]">District connectivity unavailable.</p>
                )}
              </div>
            </div>
          )}

          {/* 7. COMMODITY ALLOCATION */}
          {tab === 'commodity' && (
            <div className="p-4 md:p-6 space-y-3">
              <h2 className="text-[16px] font-semibold">Essential commodity triage</h2>
              {recommendations ? (
                <>
                  <p className="text-[12px] text-[var(--status-warning)]">{recommendations.simulated_disclaimer}</p>
                  <div className="overflow-x-auto rounded-md border border-[var(--border)]" tabIndex={0} role="region" aria-label="Corridor recommendations list">
                    <table className="w-full text-left text-[13px] tabular-nums">
                      <thead className="border-b border-[var(--border)] bg-[var(--surface-subtle)]">
                        <tr>
                          <th className="px-3 py-2 font-medium">Corridor</th>
                          <th className="px-3 py-2 font-medium">Priority cargo</th>
                          <th className="px-3 py-2 font-medium">Status</th>
                          <th className="px-3 py-2 font-medium">Recommendation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {recommendations.recommendations.map((rec) => (
                          <tr key={rec.corridor}>
                            <td className="px-3 py-2 font-medium">{rec.corridor}</td>
                            <td className="px-3 py-2">{rec.priority_cargo}</td>
                            <td className="px-3 py-2">
                              <StatusTag tone={rec.status === 'reroute_advised' ? 'warning' : 'safe'}>
                                {rec.status}
                              </StatusTag>
                            </td>
                            <td className="px-3 py-2 text-[var(--text-secondary)]">{rec.recommended_action}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="text-[13px] text-[var(--text-secondary)]">Loading corridor recommendations…</p>
              )}
            </div>
          )}

          {/* 8. RESEARCH EVIDENCE */}
          {tab === 'evidence' && (
            <div className="p-4 md:p-6 space-y-4 max-w-4xl">
              <div className="flex items-center gap-2">
                <Shield size={17} className="text-[var(--primary)]" />
                <h2 className="text-[16px] font-semibold">Hazard model &amp; scientific scope</h2>
              </div>
              {metrics?.evaluation ? (
                <dl className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] tabular-nums">
                  <div className="p-3">
                    <dt className="text-[12px] text-[var(--text-secondary)]">Selected model</dt>
                    <dd className="mt-1 text-[15px] font-semibold">{metrics.evaluation.selected_model}</dd>
                  </div>
                  <div className="p-3">
                    <dt className="text-[12px] text-[var(--text-secondary)]">Chronological ROC-AUC</dt>
                    <dd className="mt-1 text-[15px] font-semibold">
                      {metrics.evaluation.chronological_holdout?.roc_auc?.toFixed(4) ?? 'N/A'}
                    </dd>
                  </div>
                  <div className="p-3">
                    <dt className="text-[12px] text-[var(--text-secondary)]">Chronological PR-AUC</dt>
                    <dd className="mt-1 text-[15px] font-semibold">
                      {metrics.evaluation.chronological_holdout?.pr_auc?.toFixed(4) ?? 'N/A'}
                    </dd>
                  </div>
                  <div className="p-3">
                    <dt className="text-[12px] text-[var(--text-secondary)]">Training corpus</dt>
                    <dd className="mt-1 text-[15px] font-semibold">
                      {metrics.evaluation.dataset?.positives ?? 467} COOLR / {metrics.evaluation.dataset?.era5_cells ?? 'N/A'} cells
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="text-[13px] text-[var(--text-secondary)]">Evaluation metrics unavailable offline.</p>
              )}
              <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                Retrospective 2007 to 2017 NASA COOLR susceptibility ranking paired with ERA5 precipitation and Copernicus GLO-30 terrain slope/relief. Does not constitute CWC gauge-calibrated flood warning or geotechnical certification.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
