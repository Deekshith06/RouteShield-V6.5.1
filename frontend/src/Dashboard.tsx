import { useEffect, useRef, useState } from 'react'
import { AppProvider, useAppContext } from './AppContext'
import { AppShell } from './components/AppShell'
import { EmergencyModal } from './components/EmergencyModal'
import { LocationAndTrackingView } from './components/LocationAndTrackingView'
import { MapHomeView } from './components/MapHomeView'
import { OfflineMapManager } from './components/OfflineMapManager'
import { OfflineSetupModal } from './components/OfflineSetupModal'
import { OperationsView } from './components/OperationsView'
import { SettingsView } from './components/SettingsView'
import FieldReporterPWA from './FieldReporterPWA'
import type { MapCameraActions } from './MapCanvas'
import type { PlaceSearchResult } from './placeSearch'
import { ThemeProvider } from './theme/ThemeProvider'

const ONBOARDING_SEEN_KEY = 'routeshield_onboarding_dismissed_v2'

function readOnboardingDismissed(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_SEEN_KEY) === '1'
  } catch {
    return true
  }
}

function WorkspaceRouter() {
  const { view, navigate, setDestination, storedPacks, offlineRoute } = useAppContext()
  const cameraActionsRef = useRef<MapCameraActions | null>(null)
  const [selectedPlace, setSelectedPlace] = useState<PlaceSearchResult | null>(null)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [setupOpen, setSetupOpen] = useState(false)
  const [emergencyOpen, setEmergencyOpen] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)

  useEffect(() => {
    if (!readOnboardingDismissed() && storedPacks.length === 0 && !offlineRoute) {
      const timer = window.setTimeout(() => {
        if (!readOnboardingDismissed()) setSetupOpen(true)
      }, 450)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [offlineRoute, storedPacks.length])

  const handleCloseSetup = () => {
    setSetupOpen(false)
    try {
      localStorage.setItem(ONBOARDING_SEEN_KEY, '1')
    } catch {
      // Ignore
    }
  }

  const handleCloseOnboarding = () => {
    setOnboardingOpen(false)
    try {
      localStorage.setItem(ONBOARDING_SEEN_KEY, '1')
    } catch {
      // Ignore
    }
  }

  const handleSelectPlace = (place: PlaceSearchResult) => {
    setSelectedPlace(place)
    if (place.hub) {
      setDestination(place.hub)
    }
    if (view !== 'map' && view !== 'directions') {
      navigate('map')
    }
  }

  return (
    <AppShell
      onSelectPlace={handleSelectPlace}
      onboardingOpen={onboardingOpen}
      onCloseOnboarding={handleCloseOnboarding}
      onOpenOnboarding={() => setOnboardingOpen(true)}
      onOpenEmergency={() => setEmergencyOpen(true)}
      onToggleAssistant={() => {
        setAssistantOpen((v) => !v)
        if (view !== 'map' && view !== 'directions') navigate('map')
      }}
      assistantOpen={assistantOpen}
    >
      {(view === 'map' || view === 'directions') && (
        <MapHomeView
          cameraActionsRef={cameraActionsRef}
          selectedPlace={selectedPlace}
          assistantOpen={assistantOpen}
          onCloseAssistant={() => setAssistantOpen(false)}
          onOpenEmergency={() => setEmergencyOpen(true)}
          onOpenOfflineSetup={() => setSetupOpen(true)}
        />
      )}
      {view === 'offline' && <OfflineMapManager onOpenSetup={() => setSetupOpen(true)} />}
      {view === 'tracking' && <LocationAndTrackingView initialTab="tracking" />}
      {view === 'satellites' && <LocationAndTrackingView initialTab="satellites" />}
      {view === 'reports' && <FieldReporterPWA embedded />}
      {view === 'operations' && <OperationsView />}
      {view === 'settings' && <SettingsView onOpenOnboarding={() => setOnboardingOpen(true)} />}

      <OfflineSetupModal open={setupOpen} onClose={handleCloseSetup} />
      <EmergencyModal open={emergencyOpen} onClose={() => setEmergencyOpen(false)} />
    </AppShell>
  )
}

export default function Dashboard() {
  return (
    <ThemeProvider>
      <AppProvider>
        <WorkspaceRouter />
      </AppProvider>
    </ThemeProvider>
  )
}
