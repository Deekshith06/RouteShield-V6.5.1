import { AppProvider } from './AppContext'
import { OfflineMapManager } from './components/OfflineMapManager'
import { ThemeProvider } from './theme/ThemeProvider'

export function OfflineNavigation() {
  return (
    <ThemeProvider>
      <AppProvider>
        <div className="min-h-screen bg-[var(--background)] text-[var(--text-primary)]">
          <OfflineMapManager />
        </div>
      </AppProvider>
    </ThemeProvider>
  )
}
