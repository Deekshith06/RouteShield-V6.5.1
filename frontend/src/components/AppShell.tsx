import { useMemo, useState, type ReactNode } from 'react'
import {
  Activity,
  Bot,
  Compass,
  Download,
  FileWarning,
  HardDrive,
  HelpCircle,
  LocateFixed,
  Map as MapIcon,
  Monitor,
  Moon,
  MoreHorizontal,
  Navigation,
  PhoneCall,
  Radio,
  Satellite,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  UserCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import { useAppContext, type NavView } from '../AppContext'
import { searchPlaces, type PlaceSearchResult } from '../placeSearch'
import { useTheme, type ThemePreference } from '../theme/ThemeProvider'
import { Button, cn } from '../ui'

const DESKTOP_NAV_ITEMS: Array<{ id: NavView; label: string }> = [
  { id: 'map', label: 'Explore' },
  { id: 'directions', label: 'Directions' },
  { id: 'offline', label: 'Offline maps' },
  { id: 'tracking', label: 'Tracking' },
  { id: 'reports', label: 'Reports' },
  { id: 'operations', label: 'Operations' },
  { id: 'settings', label: 'Settings' },
]

const MOBILE_TABS: Array<{ id: NavView | 'more'; label: string; icon: typeof MapIcon }> = [
  { id: 'map', label: 'Map', icon: MapIcon },
  { id: 'offline', label: 'Offline', icon: Download },
  { id: 'tracking', label: 'Track', icon: Activity },
  { id: 'reports', label: 'Report', icon: FileWarning },
  { id: 'more', label: 'More', icon: MoreHorizontal },
]

export function AppShell({
  onSelectPlace,
  onboardingOpen,
  onCloseOnboarding,
  onOpenOnboarding,
  onOpenEmergency,
  onToggleAssistant,
  assistantOpen = false,
  children,
}: {
  onSelectPlace?: (place: PlaceSearchResult) => void
  onboardingOpen: boolean
  onCloseOnboarding: () => void
  onOpenOnboarding: () => void
  onOpenEmergency?: () => void
  onToggleAssistant?: () => void
  assistantOpen?: boolean
  children: ReactNode
}) {
  const {
    view,
    navigate,
    online,
    connectivityMode,
    connectionDiagnostic,
    gpsState,
    readiness,
    downloadJobs,
    districts,
    authSession,
    placesIndex,
  } = useAppContext()
  const { preference, setPreference } = useTheme()
  const [moreOpen, setMoreOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [searchFocused, setSearchFocused] = useState(false)

  const searchResults = useMemo(() => {
    if (!query.trim() && !searchFocused) return []
    const base = searchPlaces(query, districts)
    if (!query.trim() || placesIndex.size === 0) return base
    const svcHits = placesIndex.search(query, { limit: 5 }).map((h) => ({
      id: h.place.placeId,
      name: h.place.name || h.place.subcategory.replace(/_/g, ' '),
      category: 'road' as const,
      subtitle: [h.place.subcategory.replace(/_/g, ' '), h.place.district, h.place.state].filter(Boolean).join(', '),
      lon: h.place.lon,
      lat: h.place.lat,
    }))
    return [...base.slice(0, 6), ...svcHits].slice(0, 12)
  }, [query, districts, searchFocused, placesIndex])

  const activeDownloadsCount = downloadJobs.filter(
    (j) => j.status === 'downloading' || j.status === 'waiting_retry',
  ).length

  const isMapScreen = view === 'map' || view === 'directions'

  const renderSearchBox = (compact = false) => (
    <div className="relative flex-1 min-w-0">
      <label htmlFor="global-place-search" className="sr-only">
        Search destination, district, or coordinates
      </label>
      <div className="relative flex items-center">
        <Search
          size={15}
          strokeWidth={1.5}
          className="pointer-events-none absolute left-3 text-[var(--text-secondary)]"
        />
        <input
          id="global-place-search"
          type="search"
          value={query}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search hub, district, or coordinates"
          className={cn(
            'w-full border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--primary)] focus:outline-none',
            compact
              ? 'h-9 rounded-full shadow-[var(--shadow-md)] md:h-8 md:rounded-md md:bg-[var(--surface-subtle)] md:shadow-none'
              : 'h-8 rounded-md bg-[var(--surface-subtle)]',
          )}
        />
      </div>

      {searchFocused && searchResults.length > 0 && (
        <ul
          role="listbox"
          aria-label="Search suggestions"
          className="absolute left-0 right-0 top-10 z-50 max-h-72 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 shadow-[var(--shadow-md)]"
        >
          {searchResults.map((place) => (
            <li key={place.id}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  onSelectPlace?.(place)
                  setQuery(place.name)
                  setSearchFocused(false)
                }}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] hover:bg-[var(--surface-subtle)]"
              >
                <span className="min-w-0 truncate">
                  <span className="font-medium text-[var(--text-primary)]">{place.name}</span>
                  <span className="ml-2 text-[12px] text-[var(--text-secondary)]">
                    {place.subtitle}
                  </span>
                </span>
                <span className="shrink-0 text-[12px] capitalize text-[var(--text-secondary)]">
                  {place.category}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--background)] text-[var(--text-primary)]">
      {/* Desktop 48px Horizontal Instrument Navigation Bar (Zero Left Sidebar) */}
      <header className="z-30 hidden md:flex h-12 shrink-0 items-center justify-between gap-2 lg:gap-3 border-b border-[var(--nav-border)] bg-[var(--nav-surface)] px-3 lg:px-4 text-[var(--nav-text)]">
        <div className="flex items-center gap-2 lg:gap-4 shrink-0">
          <a
            href="/"
            title="RouteShield NER"
            onClick={(e) => {
              e.preventDefault()
              navigate('map')
            }}
            className="flex items-center gap-2 shrink-0 text-[var(--nav-text)] no-underline"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect x="2" y="2" width="20" height="20" rx="5" fill="var(--primary-btn-bg)" />
              <path
                d="M7 16.5L11.8 6.5L17 16.5L12 13.8L7 16.5Z"
                stroke="var(--primary-text)"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
            <span className="hidden 2xl:inline text-[14px] font-semibold tracking-tight whitespace-nowrap">
              RouteShield NER
            </span>
          </a>

          <nav aria-label="Primary navigation" className="flex items-center gap-0.5 shrink-0">
            {DESKTOP_NAV_ITEMS.map(({ id, label }) => {
              const active =
                view === id || (id === 'tracking' && view === 'satellites')
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => navigate(id)}
                  className={cn(
                    'relative inline-flex h-12 items-center px-2 lg:px-2.5 text-[12.5px] lg:text-[13px] font-medium whitespace-nowrap transition-colors duration-150',
                    active
                      ? 'text-[var(--nav-text)] font-semibold'
                      : 'text-[var(--nav-muted)] hover:text-[var(--nav-text)]',
                  )}
                >
                  <span>{label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-2 bottom-0 h-0.5 bg-[var(--route-primary)]"
                    />
                  )}
                </button>
              )
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 lg:gap-3 shrink-0">
          {!isMapScreen && <div className="hidden 2xl:block w-52">{renderSearchBox(false)}</div>}

          {/* Quiet Instrument Status Strip */}
          <div className="hidden xl:flex items-center gap-2.5 text-[12px] text-[var(--nav-muted)] tabular-nums border-r border-[var(--border)] pr-2.5 shrink-0">
            <span className="inline-flex items-center gap-1 whitespace-nowrap" title={connectionDiagnostic.detailMessage}>
              {connectivityMode === 'ONLINE' ? (
                <Wifi size={13} className="text-[var(--status-safe)] shrink-0" />
              ) : (
                <WifiOff size={13} className="text-[var(--status-warning)] shrink-0" />
              )}
              <span>{connectionDiagnostic.userLabel}</span>
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <LocateFixed
                size={13}
                className={gpsState.latestFix ? 'text-[var(--location-selected)] shrink-0' : 'shrink-0'}
              />
              <span>
                {gpsState.latestFix
                  ? `±${Math.round(gpsState.latestFix.accuracyM)}m`
                  : gpsState.permission === 'denied'
                    ? 'Denied'
                    : 'No fix'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => navigate('offline')}
              className="hidden 2xl:inline-flex items-center gap-1 whitespace-nowrap hover:text-[var(--nav-text)]"
              title="Check offline map readiness"
            >
              <HardDrive size={13} />
              <span>
                {activeDownloadsCount > 0
                  ? 'Preparing offline data'
                  : readiness?.mapsInstalled && placesIndex.size > 0
                    ? 'Offline maps ready'
                    : readiness?.mapsInstalled
                      ? 'Services missing'
                      : 'Online only'}
              </span>
            </button>
          </div>

          {authSession && (
            <button
              type="button"
              onClick={() => navigate('settings')}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <UserCheck size={13} className="text-[var(--status-safe)]" />
              <span>{authSession.username}</span>
            </button>
          )}

          {/* Light / Dark / System Switch */}
          <div
            role="group"
            aria-label="Appearance theme"
            className="inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-0.5"
          >
            {([
              ['light', Sun, 'Light'],
              ['dark', Moon, 'Dark'],
              ['system', Monitor, 'System'],
            ] as const satisfies ReadonlyArray<readonly [ThemePreference, typeof Sun, string]>).map(
              ([mode, Icon, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-label={`${label} theme`}
                  aria-pressed={preference === mode}
                  onClick={() => setPreference(mode)}
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded px-2 text-[12px] font-medium transition-colors',
                    preference === mode
                      ? 'bg-[var(--surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                  )}
                >
                  <Icon size={13} />
                  <span className="hidden 2xl:inline">{label}</span>
                </button>
              ),
            )}
          </div>

          {onToggleAssistant && (
            <button
              type="button"
              onClick={onToggleAssistant}
              aria-pressed={assistantOpen}
              className={cn(
                'inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[12px] font-medium transition-colors',
                assistantOpen
                  ? 'border-[var(--primary)] bg-[var(--primary-btn-bg)] text-[var(--primary-text)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]',
              )}
            >
              <Bot size={14} />
              <span className="hidden lg:inline">Assistant</span>
            </button>
          )}

          {onOpenEmergency && (
            <button
              type="button"
              onClick={onOpenEmergency}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2 text-[12px] font-semibold text-[var(--status-danger)] hover:opacity-90"
            >
              <PhoneCall size={13} />
              <span className="hidden lg:inline">112 SOS</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenOnboarding}
            aria-label="Coverage and guidance help"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]"
          >
            <HelpCircle size={15} />
          </button>
        </div>
      </header>

      {/* Mobile Header on Non-Map Views */}
      {!isMapScreen && (
        <header className="z-30 flex md:hidden h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault()
              navigate('map')
            }}
            className="flex items-center gap-2 text-[var(--text-primary)] no-underline shrink-0"
          >
            <Compass size={18} className="text-[var(--primary)]" />
            <span className="text-[14px] font-semibold">RouteShield NER</span>
          </a>
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-[var(--text-secondary)]">
              {online ? 'Online' : 'Offline'}
            </span>
            <button
              type="button"
              onClick={onOpenOnboarding}
              aria-label="Coverage and guidance help"
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border)]"
            >
              <HelpCircle size={15} />
            </button>
          </div>
        </header>
      )}

      {/* Main Content Canvas */}
      <main className="relative min-w-0 flex-1 overflow-hidden">
        {/* Single Responsive Map Search Omnibox (Zero Duplicate IDs) */}
        {isMapScreen && (
          <div className="pointer-events-none absolute left-3 right-3 top-3 z-20 flex items-center gap-2 md:right-auto md:w-[356px] md:max-w-[calc(100vw-24px)]">
            <div className="pointer-events-auto flex-1 min-w-0 md:rounded-lg md:border md:border-[var(--border)] md:bg-[var(--surface)] md:p-1.5 md:shadow-[var(--shadow-md)]">
              {renderSearchBox(true)}
            </div>
            <button
              type="button"
              onClick={onOpenOnboarding}
              aria-label="Coverage and guidance help"
              className="md:hidden pointer-events-auto inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)] shadow-[var(--shadow-md)]"
            >
              <HelpCircle size={16} />
            </button>
          </div>
        )}

        {children}
      </main>

      {/* Mobile 5-Tab Bottom Navigation (Concept C) */}
      <nav
        aria-label="Mobile navigation"
        className="safe-pb z-30 flex min-h-14 shrink-0 items-center justify-around border-t border-[var(--border)] bg-[var(--surface)] md:hidden"
      >
        {MOBILE_TABS.map(({ id, label, icon: Icon }) => {
          const isMore = id === 'more'
          const active = isMore
            ? moreOpen || ['directions', 'satellites', 'operations', 'settings'].includes(view)
            : view === id || (id === 'map' && view === 'directions')
          return (
            <button
              key={id}
              type="button"
              aria-current={active && !isMore ? 'page' : undefined}
              onClick={() => {
                if (isMore) {
                  setMoreOpen((v) => !v)
                } else {
                  setMoreOpen(false)
                  navigate(id)
                }
              }}
              className={cn(
                'flex min-h-[48px] min-w-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium',
                active ? 'text-[var(--route-primary)] font-semibold' : 'text-[var(--text-secondary)]',
              )}
            >
              <Icon size={18} strokeWidth={1.6} />
              <span>{label}</span>
            </button>
          )
        })}
      </nav>

      {/* Mobile "More" Drawer */}
      {moreOpen && (
        <div
          role="dialog"
          aria-label="Additional navigation and theme"
          className="fixed inset-x-0 bottom-14 z-40 border-t border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-md)] md:hidden"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[14px] font-semibold">Tools &amp; Appearance</span>
            <button
              type="button"
              onClick={() => setMoreOpen(false)}
              aria-label="Close menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border)]"
            >
              <X size={16} />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 mb-3">
            {([
              ['directions', 'Directions', Navigation],
              ['satellites', 'Satellite status', Satellite],
              ['operations', 'Operations', SlidersHorizontal],
              ['settings', 'Settings', Settings],
            ] as const).map(([id, label, Icon]) => (
              <Button
                key={id}
                variant={view === id ? 'primary' : 'outline'}
                onClick={() => {
                  navigate(id)
                  setMoreOpen(false)
                }}
                className="justify-start min-h-10"
              >
                <Icon size={16} />
                {label}
              </Button>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-[var(--border)] pt-3">
            <span className="text-[13px] font-medium text-[var(--text-secondary)]">Appearance</span>
            <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-0.5">
              {(['light', 'dark', 'system'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPreference(m)}
                  className={cn(
                    'rounded px-2.5 py-1 text-[12px] font-medium capitalize',
                    preference === m
                      ? 'bg-[var(--surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]'
                      : 'text-[var(--text-secondary)]',
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Optional Skippable Onboarding Dialog */}
      {onboardingOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="onboarding-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay-backdrop)] p-4"
        >
          <div className="w-full max-w-lg rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-md)] space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] pb-3">
              <div>
                <h2 id="onboarding-title" className="text-[18px] font-semibold">
                  RouteShield NER coverage and setup
                </h2>
                <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                  Cartographic navigation instrument for Northeast India
                </p>
              </div>
              <button
                type="button"
                onClick={onCloseOnboarding}
                aria-label="Skip introduction"
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border)]"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            <div className="divide-y divide-[var(--border)] text-[13px] text-[var(--text-primary)]">
              <div className="py-2.5">
                <strong className="font-semibold">1. Mapped coverage (8 states):</strong> Arunachal Pradesh, Assam, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim, Tripura, and the North Bengal NH-10/NH-27 connector (71,129 directed road edges).
              </div>
              <div className="py-2.5">
                <strong className="font-semibold">2. Optional location access:</strong> Browse corridor maps and plan routes without GPS. Location permission is requested only when you select My location or Start tracking.
              </div>
              <div className="py-2.5">
                <strong className="font-semibold">3. Offline maps:</strong> Open Offline maps to download regional map tiles and routing graphs for zero-signal highways. No large download begins without your confirmation.
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <Button variant="outline" onClick={onCloseOnboarding}>
                Skip for now
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  onCloseOnboarding()
                  navigate('offline')
                }}
              >
                Review offline maps
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
