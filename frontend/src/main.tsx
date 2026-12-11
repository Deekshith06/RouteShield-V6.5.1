import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import 'maplibre-gl/dist/maplibre-gl.css'
import './styles.css'
import Dashboard from './Dashboard'
import { startForegroundSync } from './db'
import { initThemeSynchronously } from './theme/ThemeProvider'

// Apply saved/system light or charcoal dark theme synchronously before mount (zero flash & CSP-safe)
initThemeSynchronously()

declare global {
  interface Window {
    __ROUTESHIELD_SW_STATE__?: {
      revision: string
      updateAvailable: boolean
      applyUpdate?: () => Promise<void>
    }
  }
}

window.__ROUTESHIELD_SW_STATE__ = { revision: 'checking', updateAvailable: false }

function requestActiveSwRevision() {
  const controller = navigator.serviceWorker?.controller;
  if (!controller) return;
  const channel = new MessageChannel();
  const timer = window.setTimeout(() => channel.port1.close(), 3000);
  channel.port1.onmessage = (event) => {
    window.clearTimeout(timer);
    channel.port1.close();
    if (controller !== navigator.serviceWorker.controller || typeof event.data?.swRevision !== 'string') return;
    const previous = window.__ROUTESHIELD_SW_STATE__;
    window.__ROUTESHIELD_SW_STATE__ = { ...previous, revision: event.data.swRevision, updateAvailable: previous?.updateAvailable ?? false };
    window.dispatchEvent(new CustomEvent('routeshield-sw-state'));
  };
  controller.postMessage({ type: 'GET_SW_VERSION' }, [channel.port2]);
}
navigator.serviceWorker?.addEventListener('controllerchange', requestActiveSwRevision);

const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    window.__ROUTESHIELD_SW_STATE__ = {
      revision: registration?.active ? 'checking active worker' : 'sw-installing',
      updateAvailable: Boolean(registration?.waiting),
      applyUpdate: async () => {
        await updateSW(true)
      },
    }
    window.dispatchEvent(new CustomEvent('routeshield-sw-state'))
    requestActiveSwRevision()
  },
  onNeedRefresh() {
    window.__ROUTESHIELD_SW_STATE__ = {
      ...(window.__ROUTESHIELD_SW_STATE__ ?? { revision: 'checking active worker' }),
      updateAvailable: true,
      applyUpdate: async () => {
        await updateSW(true)
      },
    }
    window.dispatchEvent(new CustomEvent('routeshield-sw-state'))
  },
  onRegisterError(err) {
    console.warn(err)
    window.__ROUTESHIELD_SW_STATE__ = { revision: 'sw-unavailable', updateAvailable: false }
    window.dispatchEvent(new CustomEvent('routeshield-sw-state'))
  },
})

function App() {
  useEffect(() => startForegroundSync(), [])
  return <Dashboard />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
