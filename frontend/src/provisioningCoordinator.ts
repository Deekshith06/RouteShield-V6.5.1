/**
 * Persistent Offline Provisioning Coordinator (V5.1 — V51-010).
 *
 * Single explicit state machine governing offline setup across modal, Offline maps view,
 * Assistant, and browser reloads:
 *   CONSENT_REQUIRED -> STORAGE_CHECK -> QUEUED -> DOWNLOADING -> VERIFYING -> ACTIVATING -> SELF_TEST -> READY
 * With explicit recovery/failure states:
 *   PAUSED | RETRYING | FAILED | PARTIALLY_READY
 *
 * Enforces explicit user package consent & selection; never auto-triggers large unselected
 * AI or voice weights in the background.
 */

import { offlineDownloadManager } from './offlineDownloadManager'
import {
  checkStorageQuotaSufficient,
  loadRegionPack,
  runOfflineReadinessCheck,
  type BundleResourcesStatus,
  type OfflinePackageProfile,
  type OfflineReadinessReport,
} from './offlineStorage'
import { installOptionalWebLlmModel, verifyClassifierReadiness } from './localAiClient'

export type ProvisioningPhase =
  | 'CONSENT_REQUIRED'
  | 'STORAGE_CHECK'
  | 'QUEUED'
  | 'DOWNLOADING'
  | 'VERIFYING'
  | 'ACTIVATING'
  | 'SELF_TEST'
  | 'READY'
  | 'PAUSED'
  | 'RETRYING'
  | 'FAILED'
  | 'PARTIALLY_READY'

export interface ProvisioningSelection {
  region: string
  profile: OfflinePackageProfile
  includeConversationalAi: boolean
  includeOfflineVoice: boolean
  wifiRecommended: boolean
  userConsented: boolean
}

export interface ProvisioningCoordinatorState {
  phase: ProvisioningPhase
  selection: ProvisioningSelection
  percent: number
  downloadedBytes: number
  totalBytes: number
  message: string
  error: string | null
  missingResources: string[]
  resourcesStatus: BundleResourcesStatus
  updatedAt: string
  lastReadiness: OfflineReadinessReport | null
}

const STORAGE_KEY = 'routeshield_provisioning_state_v51'

function defaultResourcesStatus(): BundleResourcesStatus {
  return {
    graph: 'missing',
    tiles: 'missing',
    places: 'missing',
    emergencyContacts: 'missing',
    classifier: 'missing',
    localAi: 'not_selected',
    voice: 'not_selected',
  }
}

export function estimateSelectionBytes(sel: ProvisioningSelection): number {
  let bytes = sel.profile === 'maps_only' ? 28_000_000 : 42_000_000
  if (sel.includeConversationalAi) bytes += 785_480_088
  if (sel.includeOfflineVoice) bytes += 45_000_000
  return bytes
}

class ProvisioningCoordinator {
  private state: ProvisioningCoordinatorState
  private readonly listeners = new Set<(state: ProvisioningCoordinatorState) => void>()
  private running = false
  private abortCtrl: AbortController | null = null
  private resetPending = false
  private activeRegion: string | null = null

  constructor() {
    this.state = this.loadPersisted()
  }

  private loadPersisted(): ProvisioningCoordinatorState {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as ProvisioningCoordinatorState
        if (parsed && parsed.selection && parsed.phase) {
          // If process died mid-flight while downloading/verifying, downgrade to PAUSED/RETRYING honestly
          if (
            parsed.phase === 'DOWNLOADING' ||
            parsed.phase === 'VERIFYING' ||
            parsed.phase === 'ACTIVATING' ||
            parsed.phase === 'SELF_TEST' ||
            parsed.phase === 'STORAGE_CHECK' ||
            parsed.phase === 'QUEUED' || parsed.phase === 'RETRYING' || parsed.phase === 'READY'
          ) {
            return {
              ...parsed,
              phase: 'PAUSED',
              message: 'Verify local resources again before resuming setup.',
              selection: { ...parsed.selection, userConsented: false },
            }
          }
          return { ...parsed, selection: { ...parsed.selection, userConsented: false } }
        }
      }
    } catch {
      // Ignore storage failures
    }
    return {
      phase: 'CONSENT_REQUIRED',
      selection: {
        region: 'ner-all',
        profile: 'maps_essential_services',
        includeConversationalAi: false,
        includeOfflineVoice: false,
        wifiRecommended: true,
        userConsented: false,
      },
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 42_000_000,
      message: 'Select an offline package and confirm storage download.',
      error: null,
      missingResources: [],
      resourcesStatus: defaultResourcesStatus(),
      updatedAt: new Date().toISOString(),
      lastReadiness: null,
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state))
    } catch {
      // Ignore quota restriction
    }
  }

  private setState(patch: Partial<ProvisioningCoordinatorState>): void {
    this.state = {
      ...this.state,
      ...patch,
      updatedAt: new Date().toISOString(),
    }
    this.persist()
    for (const fn of this.listeners) fn(this.state)
  }

  getState(): ProvisioningCoordinatorState {
    return this.state
  }

  subscribe(fn: (s: ProvisioningCoordinatorState) => void): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  updateSelection(patch: Partial<ProvisioningSelection>): ProvisioningCoordinatorState {
    if (this.running || this.resetPending) return this.state
    const nextSel: ProvisioningSelection = { ...this.state.selection, ...patch }
    if (nextSel.region !== this.state.selection.region || nextSel.profile !== this.state.selection.profile || nextSel.includeConversationalAi !== this.state.selection.includeConversationalAi || nextSel.includeOfflineVoice !== this.state.selection.includeOfflineVoice) {
      nextSel.userConsented = patch.userConsented === true
    }
    this.setState({
      selection: nextSel,
      totalBytes: estimateSelectionBytes(nextSel),
    })
    return this.state
  }

  pause(): void {
    this.abortCtrl?.abort()
    if (this.activeRegion) offlineDownloadManager.pause(this.activeRegion)
    if (this.running) {
      this.setState({
        phase: 'PAUSED',
        message: 'Provisioning paused cleanly; verified downloads preserved for resume.',
      })
    }
  }

  async reset(): Promise<void> {
    this.resetPending = true
    this.pause()
    const region = this.activeRegion ?? this.state.selection.region
    try {
      await offlineDownloadManager.cancel(region)
    } finally {
      this.setState({
        phase: 'CONSENT_REQUIRED',
        selection: { ...this.state.selection, userConsented: false },
        percent: 0,
        downloadedBytes: 0,
        error: null,
        missingResources: [],
        lastReadiness: null,
        resourcesStatus: defaultResourcesStatus(),
        message: 'Select an offline package and confirm storage download.',
      })
      this.resetPending = false
    }
  }

  async start(selectionOverride?: Partial<ProvisioningSelection>): Promise<ProvisioningCoordinatorState> {
    if (this.running || this.resetPending) return this.state
    const sel: ProvisioningSelection = {
      ...this.state.selection,
      ...selectionOverride,
    }
    const changed = sel.region !== this.state.selection.region || sel.profile !== this.state.selection.profile || sel.includeConversationalAi !== this.state.selection.includeConversationalAi || sel.includeOfflineVoice !== this.state.selection.includeOfflineVoice
    if (changed && selectionOverride?.userConsented !== true) sel.userConsented = false
    if (!sel.userConsented) {
      this.setState({
        phase: 'CONSENT_REQUIRED',
        selection: sel,
        error: 'Explicit user confirmation required before downloading offline resources.',
        message: 'Confirm offline package selection to begin.',
      })
      return this.state
    }
    this.running = true
    this.abortCtrl = new AbortController()
    this.activeRegion = sel.region
    const signal = this.abortCtrl.signal
    const checkActive = () => signal.throwIfAborted()
    const totalEstimated = estimateSelectionBytes(sel)

    try {
      this.setState({
        phase: 'STORAGE_CHECK',
        selection: sel,
        error: null,
        percent: 5,
        totalBytes: totalEstimated,
        message: `Checking browser storage quota (~${Math.round(totalEstimated / (1024 * 1024))} MB needed)...`,
      })

      const quota = await checkStorageQuotaSufficient(totalEstimated)
      checkActive()
      if (!quota.ok) {
        this.setState({
          phase: 'FAILED',
          error: quota.warning || 'Insufficient device storage quota for selected package.',
          message: 'Free storage or choose a smaller state package.',
        })
        return this.state
      }

      this.setState({
        phase: 'QUEUED',
        percent: 10,
        message: `Queued ${sel.region} (${sel.profile.replace(/_/g, ' ')})...`,
      })

      // Track download job progress while downloading
      const unsub = offlineDownloadManager.subscribe(() => {
        const job = offlineDownloadManager.getJob(sel.region)
        if (!job || signal.aborted) return
        const nextPhase: ProvisioningPhase =
          job.status === 'waiting_retry'
            ? 'RETRYING'
            : job.status === 'paused'
              ? 'PAUSED'
              : 'DOWNLOADING'
        this.setState({
          phase: nextPhase,
          percent: Math.min(80, Math.max(10, Math.round(job.percent * 0.75) + 10)),
          downloadedBytes: job.downloadedBytes,
          totalBytes: job.totalBytes > 0 ? job.totalBytes : totalEstimated,
          message: job.message,
        })
      })

      try {
        await offlineDownloadManager.startOrResume(sel.region, {
          profile: sel.profile,
          requireEssentialPlaces: sel.profile !== 'maps_only',
        })
      } catch (err) {
        unsub()
        checkActive()
        if (err instanceof DOMException && err.name === 'AbortError') {
          this.setState({
            phase: 'PAUSED',
            message: 'Paused — verified tiles kept cleanly for resume.',
          })
          return this.state
        }
        const msg = err instanceof Error ? err.message : 'Provisioning download failed'
        const readiness = await runOfflineReadinessCheck().catch(() => null)
        checkActive()
        const isPartial = Boolean(readiness && readiness.mapsInstalled && msg.includes('PARTIAL'))
        this.setState({
          phase: isPartial ? 'PARTIALLY_READY' : 'FAILED',
          error: msg,
          missingResources: readiness?.partialResourcesMissing ?? ['Essential services bundle'],
          lastReadiness: readiness,
          message: isPartial
            ? 'Maps cached, but essential services failed. Retry missing resources.'
            : msg,
        })
        return this.state
      }
      unsub()
      checkActive()

      // Optional large conversational AI (ONLY if user explicitly consented!)
      let localAiStatus: BundleResourcesStatus['localAi'] = sel.includeConversationalAi ? 'missing' : 'not_selected'
      if (sel.includeConversationalAi) {
        this.setState({
          phase: 'DOWNLOADING',
          percent: 82,
          message: 'Installing local generative AI model weights (explicitly selected)...',
        })
        const aiRes = await installOptionalWebLlmModel((pct, text) => {
          if (signal.aborted) return
          this.setState({
            phase: 'DOWNLOADING',
            percent: Math.min(90, 82 + Math.round(pct * 0.08)),
            message: text,
          })
        }, signal)
        checkActive()
        localAiStatus = aiRes.ok ? 'verified' : 'failed'
        if (!aiRes.ok) {
          console.warn('[ProvisioningCoordinator] Local AI setup note:', aiRes.message)
        }
      }

      // Optional offline voice (honest browser/engine capability check)
      const voiceStatus: BundleResourcesStatus['voice'] = sel.includeOfflineVoice ? 'missing' : 'not_selected'

      this.setState({
        phase: 'VERIFYING',
        percent: 92,
        message: 'Verifying SHA-256 checksums, tile cache completeness, and classifier artifacts...',
      })

      const stored = await loadRegionPack(sel.region).catch(() => null)
      const clfSelfTest = await verifyClassifierReadiness().catch(() => ({
        ready: false,
        detail: 'Classifier check failed',
      }))

      checkActive()
      this.setState({
        phase: 'ACTIVATING',
        percent: 95,
        message: 'Activating verified offline routing graph & essential places index...',
      })

      this.setState({
        phase: 'SELF_TEST',
        percent: 98,
        message: 'Running live offline readiness & routing self-test...',
      })

      const readiness = await runOfflineReadinessCheck(null, sel.region)
      checkActive()
      const missing: string[] = [...readiness.partialResourcesMissing]
      if (!stored || !readiness.mapsInstalled) missing.push('Selected region map tiles')
      if (!readiness.routingAvailable) missing.push('Selected region routing graph')
      if (!readiness.serviceWorkerReady) missing.push('Active offline service worker')
      if (sel.profile !== 'maps_only' && (!readiness.placesInstalled || !readiness.capabilities?.emergencyContacts)) missing.push('Selected region essential services and emergency contacts')
      if (sel.includeOfflineVoice) missing.push('Offline speech recognition runtime (not implemented in browser)')
      if (sel.includeConversationalAi && localAiStatus !== 'verified') {
        missing.push('Local generative AI weights')
      }
      if (!clfSelfTest.ready && sel.profile !== 'maps_only') {
        missing.push('Local intent classifier self-test')
      }

      const finalPhase: ProvisioningPhase =
        readiness.status === 'integrity_failed'
          ? 'FAILED'
          : missing.length > 0 || (sel.profile !== 'maps_only' && !readiness.placesInstalled)
            ? 'PARTIALLY_READY'
            : 'READY'

      this.setState({
        phase: finalPhase,
        percent: finalPhase === 'READY' ? 100 : 90,
        missingResources: missing,
        lastReadiness: readiness,
        resourcesStatus: {
          graph: readiness.routingAvailable ? 'verified' : 'missing',
          tiles: readiness.mapsInstalled ? 'verified' : 'missing',
          places: readiness.placesInstalled ? 'verified' : 'missing',
          emergencyContacts: readiness.capabilities?.emergencyContacts ? 'verified' : 'missing',
          classifier: clfSelfTest.ready ? 'verified' : 'missing',
          localAi: localAiStatus,
          voice: voiceStatus,
        },
        error: finalPhase === 'READY' ? null : missing.join(', ') || readiness.headline,
        message:
          finalPhase === 'READY'
            ? `Verified ready (${readiness.headline})`
            : `Partially ready — missing: ${missing.join(', ') || 'essential resources'}`,
      })
      return this.state
    } catch (err) {
      if (!signal.aborted) this.setState({ phase: 'FAILED', error: err instanceof Error ? err.message : 'Setup failed', message: 'Offline setup failed; retry when ready.' })
      return this.state
    } finally {
      this.running = false
      this.abortCtrl = null
      this.activeRegion = null
    }
  }

  async retryMissingResources(): Promise<ProvisioningCoordinatorState> {
    // Recheck the entire selected package, including optional resources, not just places.
    return this.start()
  }
}

export const provisioningCoordinator = new ProvisioningCoordinator()
