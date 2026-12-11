import { useState, type FormEvent } from 'react'
import { Monitor, Moon, RefreshCw, ShieldCheck, Sun } from 'lucide-react'
import { useAppContext, usePendingOutboxCount } from '../AppContext'
import { hubs } from '../api'
import { APP_BUILD_INFO } from '../buildInfo'
import { flushReports } from '../db'
import { inspectOfflineVoiceCapabilities } from '../offlineVoice'
import { useTheme, type ThemePreference } from '../theme/ThemeProvider'
import { Button, StatusTag } from '../ui'

export function SettingsView({ onOpenOnboarding }: { onOpenOnboarding: () => void }) {
  const {
    navigate,
    status,
    geography,
    gpsController,
    gpsState,
    voiceEnabled,
    setVoiceEnabled,
    browserCaps,
    authSession,
    login,
    logout,
    readiness,
    checkReadiness,
    online,
    loadedRegion,
    stepTunnelDeadReckoning,
    injectControlledPositionFix,
    activeRouteEdges,
    swRevision,
    swUpdateAvailable,
    applySwUpdate,
    aiReadiness,
  } = useAppContext()
  const { preference, setPreference } = useTheme()
  const pendingReports = usePendingOutboxCount()
  const voiceCaps = inspectOfflineVoiceCapabilities()

  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [loginErr, setLoginErr] = useState('')
  const [syncMsg, setSyncMsg] = useState('')

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault()
    setLoginErr('')
    try {
      await login(user.trim(), pass)
      setPass('')
    } catch {
      setLoginErr('Invalid operator credentials or suspended account.')
    }
  }

  const handleSyncOutbox = async () => {
    setSyncMsg('')
    const ok = await flushReports(true)
    setSyncMsg(ok ? 'All queued reports synchronized.' : 'Pending reports remain waiting for connectivity or operator sign-in.')
  }

  return (
    <div className="h-full overflow-y-auto bg-[var(--background)]">
      <div className="border-b border-[var(--border)] bg-[var(--surface)] px-4 py-4 md:px-6">
        <div className="mx-auto max-w-5xl">
          <h1 className="text-[22px] font-semibold tracking-tight">Settings</h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Appearance, offline storage, location behavior, operator account, licensing, and scientific disclosures
          </p>
        </div>
      </div>

      <div className="mx-auto grid max-w-5xl grid-cols-1 md:grid-cols-12 gap-6 p-4 md:p-6 items-start">
        {/* Left Section Index */}
        <nav aria-label="Settings sections" className="hidden md:flex md:col-span-3 flex-col gap-1 sticky top-6 text-[13px]">
          <a href="#settings-appearance" className="rounded px-2.5 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface)] hover:text-[var(--text-primary)] no-underline">
            Appearance
          </a>
          <a href="#settings-offline" className="rounded px-2.5 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface)] hover:text-[var(--text-primary)] no-underline">
            Offline maps &amp; updates
          </a>
          <a href="#settings-location" className="rounded px-2.5 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface)] hover:text-[var(--text-primary)] no-underline">
            Location &amp; guidance
          </a>
          <a href="#settings-sync" className="rounded px-2.5 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface)] hover:text-[var(--text-primary)] no-underline">
            Synchronization
          </a>
          <a href="#settings-account" className="rounded px-2.5 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface)] hover:text-[var(--text-primary)] no-underline">
            Operator account
          </a>
          <a href="#settings-about" className="rounded px-2.5 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface)] hover:text-[var(--text-primary)] no-underline">
            Attribution &amp; limitations
          </a>
        </nav>

        {/* Right Hairline-Divided Settings Ledger */}
        <div className="md:col-span-9 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-5">
          {/* Appearance */}
          <section id="settings-appearance" className="py-5 space-y-3">
            <h2 className="text-[16px] font-semibold">Appearance</h2>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Light and Dark themes work offline and preserve active routes, downloads, and tracking.
            </p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Select application appearance">
              {([
                ['light', Sun, 'Light'],
                ['dark', Moon, 'Dark'],
                ['system', Monitor, 'System'],
              ] as const satisfies ReadonlyArray<readonly [ThemePreference, typeof Sun, string]>).map(
                ([id, Icon, label]) => (
                  <Button
                    key={id}
                    variant={preference === id ? 'primary' : 'outline'}
                    aria-pressed={preference === id}
                    onClick={() => setPreference(id)}
                  >
                    <Icon size={15} />
                    {label}
                  </Button>
                ),
              )}
            </div>
          </section>

          {/* Offline Storage & Updates */}
          <section id="settings-offline" className="py-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold">Offline storage &amp; map updates</h2>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => void checkReadiness()}>
                  <ShieldCheck size={15} /> Check readiness
                </Button>
                <Button variant="outline" onClick={() => navigate('offline')}>
                  Manage offline maps
                </Button>
              </div>
            </div>
            <div className="text-[13px] text-[var(--text-secondary)] tabular-nums">
              {readiness
                ? `${readiness.headline} (${readiness.installedRegions.length} installed pack(s))`
                : 'Run readiness check to inspect stored packs and browser storage quota.'}
            </div>
          </section>

          {/* Location, Tracking & Voice Guidance */}
          <section id="settings-location" className="py-5 space-y-3">
            <h2 className="text-[16px] font-semibold">Tracking, permissions &amp; guidance</h2>
            <div className="divide-y divide-[var(--border)] text-[13px]">
              <div className="flex items-center justify-between py-2.5">
                <span>Browser location permission</span>
                <StatusTag tone={gpsState.permission === 'granted' ? 'safe' : 'neutral'}>
                  {gpsState.permission}
                </StatusTag>
              </div>
              <label className="flex items-center justify-between gap-3 py-2.5">
                <span>Battery-saver GPS polling (5s cadence)</span>
                <input
                  type="checkbox"
                  checked={gpsState.batterySaver}
                  onChange={(e) => gpsController.setBatterySaver(e.target.checked)}
                />
              </label>
              <label className="flex items-center justify-between gap-3 py-2.5">
                <span>
                  Spoken turn guidance{' '}
                  {!browserCaps.speechSynthesis && (
                    <span className="text-[12px] text-[var(--text-secondary)]">(Speech API unavailable in this browser)</span>
                  )}
                </span>
                <input
                  type="checkbox"
                  checked={voiceEnabled}
                  disabled={!browserCaps.speechSynthesis}
                  onChange={(e) => setVoiceEnabled(e.target.checked)}
                />
              </label>
              <div className="flex items-center justify-between pt-2.5">
                <span>Native Android satellite diagnostics</span>
                <Button variant="outline" onClick={() => navigate('satellites')}>
                  Open Satellite status
                </Button>
              </div>
            </div>
          </section>

          {/* Synchronization */}
          <section id="settings-sync" className="py-5 space-y-3">
            <h2 className="text-[16px] font-semibold">Synchronization</h2>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-[13px] text-[var(--text-secondary)] tabular-nums">
                Connection: <strong>{online ? 'Online' : 'Offline'}</strong>, Pending reports:{' '}
                <strong>{pendingReports}</strong>
              </div>
              <Button variant="outline" onClick={() => void handleSyncOutbox()}>
                <RefreshCw size={15} /> Sync pending reports now
              </Button>
            </div>
            {syncMsg && <p className="text-[12px] text-[var(--text-secondary)]">{syncMsg}</p>}
          </section>

          {/* Operator Account */}
          <section id="settings-account" className="py-5 space-y-3">
            <h2 className="text-[16px] font-semibold">Operator account</h2>
            {authSession ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-[13px]">
                  Signed in as <strong>{authSession.username}</strong> ({authSession.role})
                </div>
                <Button variant="outline" onClick={() => void logout()}>
                  Sign out cleanly
                </Button>
              </div>
            ) : (
              <form className="grid max-w-md grid-cols-1 sm:grid-cols-2 gap-2.5" onSubmit={(e) => void handleLogin(e)}>
                <input
                  type="text"
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  placeholder="Username"
                  className="h-9 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[13px]"
                />
                <input
                  type="password"
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  placeholder="Password"
                  className="h-9 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[13px]"
                />
                {loginErr && <p className="sm:col-span-2 text-[12px] text-[var(--status-danger)]">{loginErr}</p>}
                <Button type="submit" variant="primary" className="sm:col-span-2">
                  Sign in
                </Button>
              </form>
            )}
          </section>

          {/* Separated Simulation & Field Testing Diagnostics (Not in Normal Driving UI) */}
          <section id="settings-testing" className="py-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold">Simulation &amp; Field Testing Tools</h2>
              <StatusTag tone="neutral">Test harness</StatusTag>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Controlled simulation utilities are isolated here rather than shown during normal driving navigation.
            </p>
            <div className="text-[12px] text-[var(--text-secondary)]">
              Offline speech status: {voiceCaps.capabilityNote}
            </div>
            <div className="flex flex-wrap gap-2">
              {loadedRegion && (
                <Button variant="outline" onClick={stepTunnelDeadReckoning}>
                  Simulate tunnel DR (+10s test)
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  const startPt = activeRouteEdges[0]?.coords[0]
                  injectControlledPositionFix({
                    lon: startPt ? startPt[0] : hubs.Guwahati[0],
                    lat: startPt ? startPt[1] : hubs.Guwahati[1],
                    accuracyM: 9,
                    headingDeg: 110,
                    speedMps: 14,
                  })
                }}
              >
                Inject controlled sample trace fix (Guwahati)
              </Button>
            </div>
          </section>

          {/* Privacy, Attributions & Research Limitations */}
          <section id="settings-about" className="py-5 space-y-3 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold">About, version &amp; limitations</h2>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={swUpdateAvailable ? 'primary' : 'outline'}
                  onClick={() => {
                    if (swUpdateAvailable) {
                      void applySwUpdate()
                    } else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
                      void navigator.serviceWorker.getRegistration().then((r) => r?.update())
                    }
                  }}
                >
                  {swUpdateAvailable ? 'Install waiting app update' : 'Check for app updates'}
                </Button>
                <Button variant="outline" onClick={onOpenOnboarding}>
                  View offline setup guide
                </Button>
              </div>
            </div>
            <div
              data-testid="settings-version-diagnostics"
              className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[12px] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 tabular-nums"
            >
              <div>
                <span className="text-[var(--text-secondary)]">Application version: </span>
                <strong className="font-mono text-[var(--text-primary)]">{APP_BUILD_INFO.version}</strong>
              </div>
              <div>
                <span className="text-[var(--text-secondary)]">Git commit: </span>
                <strong className="font-mono text-[var(--text-primary)]">{APP_BUILD_INFO.commit}</strong>
              </div>
              <div>
                <span className="text-[var(--text-secondary)]">Build timestamp: </span>
                <strong className="font-mono text-[var(--text-primary)]">{APP_BUILD_INFO.builtAt.slice(0, 19)}</strong>
              </div>
              <div>
                <span className="text-[var(--text-secondary)]">Frontend / Backend: </span>
                <strong className="font-mono text-[var(--text-primary)]">
                  {APP_BUILD_INFO.version} / {status?.backend_version ?? 'offline'}
                </strong>
              </div>
              <div>
                <span className="text-[var(--text-secondary)]">Service Worker: </span>
                <strong className="font-mono text-[var(--text-primary)]">{swRevision}</strong>
              </div>
              <div>
                <span className="text-[var(--text-secondary)]">Geographic generation: </span>
                <strong className="font-mono text-[var(--text-primary)]">
                  {geography >= 0 ? `gen ${geography}` : loadedRegion ? `${loadedRegion} cached` : 'unavailable'}
                </strong>
              </div>
              <div className="sm:col-span-2">
                <span className="text-[var(--text-secondary)]">Assistant model revision: </span>
                <strong className="font-mono text-[var(--text-primary)]">
                  clf-v6 ({aiReadiness.lightweightClassifier}) · qwen0.5b-q4 ({aiReadiness.conversationalModel})
                </strong>
              </div>
            </div>
            <div className="space-y-2 text-[var(--text-secondary)] leading-relaxed">
              <p>
                <strong>Privacy (DPDP Act 2023):</strong> Unauthenticated endpoints never return witness notes, personal device locations, or private operator identifiers. Pending field reports remain scoped to the signed-in account on your device.
              </p>
              <p>
                <strong>Data Attribution:</strong> Road network: © OpenStreetMap contributors via Geofabrik (ODbL 1.0). Boundaries: geoBoundaries IND ADM1/ADM2 (CC BY 4.0). Elevation: Copernicus DEM GLO-30. Landslide history: NASA COOLR (CC0). Weather: ERA5 &amp; Open-Meteo (CC BY 4.0).
              </p>
              <p className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <strong>Research Limitations:</strong> RouteShield NER is a public research and logistics demonstration system (Apache-2.0 source). Hazard probabilities use historical 2007 to 2017 retrospective models and uncalibrated discharge metrics; they do not certify road safety or replace emergency authorities.
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
