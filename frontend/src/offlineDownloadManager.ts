import {
  clearDownloadCheckpoint,
  downloadRegionalOfflineBundle,
  listDownloadCheckpoints,
  type DownloadCheckpoint,
  type OfflinePackageProfile,
  type PackDownloadProgress,
  type StoredRegionPackMeta,
} from './offlineStorage'

export type QueueJobStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'waiting_retry'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface DownloadJobState {
  region: string
  status: QueueJobStatus
  doneTiles: number
  totalTiles: number
  downloadedBytes: number
  totalBytes: number
  percent: number
  retryInSec: number | null
  message: string
  error: string | null
  updatedAt: number
}

class OfflineDownloadManager {
  private readonly jobs = new Map<string, DownloadJobState>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly listeners = new Set<() => void>()
  private readonly activePromises = new Map<string, Promise<StoredRegionPackMeta>>()

  constructor() {
    if (typeof window !== 'undefined') {
      this.hydrateFromCheckpoints()
      window.addEventListener('online', () => {
        // Automatically resume waiting jobs cleanly when network recovers
        for (const job of this.jobs.values()) {
          if (job.status === 'waiting_retry') {
            // Active downloads already retry internally; do not start a second job with lost selection.
            if (!this.activePromises.has(job.region)) this.jobs.set(job.region, { ...job, status: 'paused', message: 'Resume the selected package to retry.' })
          }
        }
      })
    }
  }

  hydrateFromCheckpoints(): void {
    const ckpts: DownloadCheckpoint[] = listDownloadCheckpoints()
    for (const c of ckpts) {
      if (this.jobs.has(c.region)) continue
      const total = Math.max(1, c.urls.length)
      const done = c.completedUrls.length
      this.jobs.set(c.region, {
        region: c.region,
        status: 'paused',
        doneTiles: done,
        totalTiles: total,
        downloadedBytes: c.downloadedBytes,
        totalBytes: c.estimatedBytes,
        percent: Math.min(99, Math.round((done / total) * 100)),
        retryInSec: null,
        message: `Resumable download paused (${done}/${total} tiles stored)`,
        error: null,
        updatedAt: Date.parse(c.updatedAt) || Date.now(),
      })
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  private emit(): void {
    for (const fn of this.listeners) fn()
  }

  getJobs(): DownloadJobState[] {
    return Array.from(this.jobs.values()).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  getJob(region: string): DownloadJobState | undefined {
    return this.jobs.get(region)
  }

  hasActiveDownloads(): boolean {
    return this.activePromises.size > 0
  }

  startOrResume(
    region: string,
    options: { profile?: OfflinePackageProfile; requireEssentialPlaces?: boolean } = {},
  ): Promise<StoredRegionPackMeta> {
    const existing = this.activePromises.get(region)
    if (existing) {
      // Prevent duplicate parallel download of the same region pack
      return existing
    }

    const controller = new AbortController()
    this.controllers.set(region, controller)
    const prev = this.jobs.get(region)
    this.jobs.set(region, {
      region,
      status: 'downloading',
      doneTiles: prev?.doneTiles ?? 0,
      totalTiles: prev?.totalTiles ?? 1,
      downloadedBytes: prev?.downloadedBytes ?? 0,
      totalBytes: prev?.totalBytes ?? 0,
      percent: prev?.percent ?? 0,
      retryInSec: null,
      message: prev?.doneTiles ? 'Resuming interrupted download...' : 'Starting offline download...',
      error: null,
      updatedAt: Date.now(),
    })
    this.emit()

    const p = downloadRegionalOfflineBundle(region, {
      signal: controller.signal,
      resumable: true,
      maxTransientRetries: 5,
      keepStagingOnAbort: true,
      profile: options.profile,
      requireEssentialPlaces: options.requireEssentialPlaces,
      onProgress: (prog: PackDownloadProgress) => {
        if (controller.signal.aborted) return
        const total = Math.max(1, prog.totalTiles)
        const pct = prog.phase === 'done' ? 100 : Math.min(99, Math.round((prog.doneTiles / total) * 100))
        const status: QueueJobStatus =
          prog.phase === 'waiting_retry'
            ? 'waiting_retry'
            : prog.phase === 'done'
              ? 'completed'
              : 'downloading'
        const current = this.jobs.get(region)
        this.jobs.set(region, {
          region,
          status,
          doneTiles: prog.doneTiles,
          totalTiles: prog.totalTiles,
          downloadedBytes: prog.downloadedBytes ?? current?.downloadedBytes ?? 0,
          totalBytes: prog.totalBytes ?? current?.totalBytes ?? 0,
          percent: pct,
          retryInSec: prog.retryInSec ?? null,
          message: prog.message,
          error: null,
          updatedAt: Date.now(),
        })
        this.emit()
      },
    })
      .then((meta) => {
        controller.signal.throwIfAborted()
        this.jobs.set(region, {
          region,
          status: 'completed',
          doneTiles: meta.tileCount,
          totalTiles: meta.tileCount,
          downloadedBytes: meta.downloadedBytes ?? meta.estimatedBytes,
          totalBytes: meta.estimatedBytes,
          percent: 100,
          retryInSec: null,
          message: `Ready (${meta.edgeCount.toLocaleString()} road edges · gen ${meta.generation})`,
          error: null,
          updatedAt: Date.now(),
        })
        this.emit()
        return meta
      })
      .catch((err: unknown) => {
        const isAbort = err instanceof DOMException && err.name === 'AbortError'
        const current = this.jobs.get(region)
        if (current?.status === 'cancelled') {
          this.emit()
          throw err
        }
        const msg = err instanceof Error ? err.message : 'Download interrupted'
        this.jobs.set(region, {
          region,
          status: isAbort ? 'paused' : 'failed',
          doneTiles: current?.doneTiles ?? 0,
          totalTiles: current?.totalTiles ?? 1,
          downloadedBytes: current?.downloadedBytes ?? 0,
          totalBytes: current?.totalBytes ?? 0,
          percent: current?.percent ?? 0,
          retryInSec: null,
          message: isAbort
            ? `Paused (${current?.doneTiles ?? 0}/${current?.totalTiles ?? '?'} tiles kept)`
            : msg,
          error: isAbort ? null : msg,
          updatedAt: Date.now(),
        })
        this.emit()
        throw err
      })
      .finally(() => {
        this.activePromises.delete(region)
        this.controllers.delete(region)
      })

    this.activePromises.set(region, p)
    return p
  }

  pause(region: string): void {
    const ctrl = this.controllers.get(region)
    if (ctrl) {
      ctrl.abort()
    }
  }

  async cancel(region: string): Promise<void> {
    const current = this.jobs.get(region)
    if (current) {
      this.jobs.set(region, {
        ...current,
        status: 'cancelled',
        message: 'Download cancelled',
        updatedAt: Date.now(),
      })
    }
    this.controllers.get(region)?.abort()
    await this.activePromises.get(region)?.catch(() => {})
    clearDownloadCheckpoint(region)
    this.jobs.delete(region)
    this.emit()
  }
}

export const offlineDownloadManager = new OfflineDownloadManager()
