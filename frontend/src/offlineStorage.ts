/**
 * IndexedDB Storage & Resumable Checksum-Verified Pack Manager for Offline Maps & Graphs.
 *
 * Isolation guarantee: uses a dedicated IndexedDB database (`routeshield_offline_maps_v1`),
 * never sharing stores with queued offline field reports (`ner-field-reports`), so deleting or
 * upgrading any offline regional map pack NEVER risks losing queued incident reports.
 */

import {
  loadEmergencyDirectory,
  saveEmergencyDirectory,
  type EmergencyDirectoryBundle,
} from './emergencyDirectory'
import type { EssentialPlaceRecord } from './landmarkNavigation'
import { OfflineGraphPack } from './offlineRouter'
import {
  deleteEssentialPlacesBundle,
  listEssentialPlacesBundles,
  loadAllEssentialPlacesMerged,
  saveEssentialPlacesBundle,
  sha256PlacesHex,
} from './offlineSearch'
import { inspectOfflineVoiceCapabilities } from './offlineVoice'
import {
  verifyClassifierReadiness,
  getVerifiedLocalAiRuntimeState,
} from './localAiClient'
import { getOfflinePlaceIndexCount, saveOfflinePlaceIndex, type CachedPlaceRecord } from './placeSearch'
import { syncOfflineJunctionsAndImagery } from './weatherClient'

const DB_NAME = 'routeshield_offline_maps_v1'
const DB_VERSION = 2
const PACKS_STORE = 'region_packs'
const SNAPSHOT_STORE = 'region_snapshots'

export const VERSIONED_TILE_CACHE_PREFIX = 'ner-tiles-gen-'
const DOWNLOAD_CHECKPOINT_PREFIX = 'routeshield_dl_ckpt_v1:'

export type OfflinePackageProfile =
  | 'maps_only'
  | 'maps_essential_services'
  | 'complete_offline_package'

export type ResourceIntegrityStatus =
  | 'verified'
  | 'missing'
  | 'corrupted'
  | 'failed'
  | 'not_selected'

export interface BundleResourcesStatus {
  graph: ResourceIntegrityStatus
  tiles: ResourceIntegrityStatus
  places: ResourceIntegrityStatus
  emergencyContacts: ResourceIntegrityStatus
  classifier: ResourceIntegrityStatus
  localAi: ResourceIntegrityStatus
  voice: ResourceIntegrityStatus
}

export interface StoredRegionPackMeta {
  region: string
  generation: number
  revision: number
  sha256: string
  nodeCount: number
  edgeCount: number
  tileCount: number
  tileCacheName?: string
  expectedTileUrls?: string[]
  installedProfile?: OfflinePackageProfile
  resourcesStatus?: BundleResourcesStatus
  partialFailureReason?: string | null
  estimatedBytes: number
  downloadedBytes?: number
  downloadedAt: string
  validUntil: string
  lastUsedAt: string
  hazardAgeSec?: number | null
  searchEntriesCount?: number
  placesCount?: number
  hasLightAndDarkStyles?: boolean
}

export interface StoredRegionPack {
  region: string
  meta: StoredRegionPackMeta
  graph: OfflineGraphPack
}

export interface CachedHazardSnapshot {
  region: string
  generation: number
  revision: number
  cachedAt: string
  blockedCount: number
  elevatedCount: number
  roadsSample: Array<{ edgeId: number; name: string | null; ref: string | null; lon: number; lat: number; blocked: boolean; risk: number | null }>
}

export interface DownloadCheckpoint {
  region: string
  generation: number
  revision: number
  stagedCacheName: string
  urls: string[]
  completedUrls: string[]
  downloadedBytes: number
  estimatedBytes: number
  updatedAt: string
}

export interface PackDownloadProgress {
  region: string
  phase:
    | 'quota_check'
    | 'downloading_graph'
    | 'verifying_sha256'
    | 'downloading_tiles'
    | 'waiting_retry'
    | 'paused'
    | 'committing'
    | 'done'
    | 'cancelled'
  doneTiles: number
  totalTiles: number
  downloadedBytes?: number
  totalBytes?: number
  retryInSec?: number
  message: string
}

export type OfflineReadinessStatus =
  | 'ready'
  | 'update_recommended'
  | 'incomplete'
  | 'storage_insufficient'
  | 'integrity_failed'
  | 'not_installed'

export interface OfflineReadinessReport {
  status: OfflineReadinessStatus
  headline: string
  installedProfile: OfflinePackageProfile | 'none'
  mapsInstalled: boolean
  routingAvailable: boolean
  searchAvailable: boolean
  placesInstalled: boolean
  placesCount: number
  placesCorrupted: boolean
  classifierReady: boolean
  classifierDetail: string
  aiAssistantReady: boolean
  aiAssistantDetail: string
  updateRecommended: boolean
  downloadIncomplete: boolean
  storageInsufficient: boolean
  integrityFailed: boolean
  serviceWorkerReady: boolean
  storagePersisted: boolean | null
  availableBytes: number | null
  usedBytes: number | null
  partialResourcesMissing: string[]
  installedRegions: StoredRegionPackMeta[]
  lastUpdatedAt: string | null
  cachedHazardAgeMinutes: number | null
  generationConsistent: boolean
  checks: Array<{ label: string; ok: boolean; detail: string }>
  capabilities?: {
    maps: boolean
    routing: boolean
    geographicSearch: boolean
    emergencyContacts: boolean
    essentialServicesDb: boolean
    intentClassifier: boolean
    conversationalModel: boolean
    voiceRecognition: boolean
    textToSpeech: boolean
  }
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(PACKS_STORE)) {
        db.createObjectStore(PACKS_STORE, { keyPath: 'region' })
      }
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'region' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export function canonicalPackPayload(pack: OfflineGraphPack): string {
  const qNodes = pack.nodes.map((n) => [
    Math.trunc(n[0]),
    Math.round(n[1] * 1_000_000),
    Math.round(n[2] * 1_000_000),
  ])
  const qEdges = pack.edges.map((e) => [
    Math.trunc(e[0]),
    Math.trunc(e[1]),
    Math.trunc(e[2]),
    Math.round(e[3] * 100),
    Math.round(e[4] * 100),
    e[6] === null ? null : Math.round(e[6] * 10_000),
    Boolean(e[8]),
    Boolean(e[9]),
    Boolean(e[11]),
    Array.isArray(e[19])
      ? e[19].map((w) => Math.trunc(w))
      : e[14] !== null && e[14] !== undefined
        ? [Math.trunc(e[14])]
        : [],
  ])
  const qTurns = pack.turn_restrictions.map((t) =>
    t.length <= 4
      ? [Math.trunc(t[0]), Math.trunc(t[1]), Math.trunc(t[2]), String(t[3])]
      : [
          Math.trunc(t[0]),
          Math.trunc(t[1]),
          Math.trunc(t[2]),
          String(t[3]),
          String(t[4]),
          Array.isArray(t[5]) ? t[5].map((w) => Math.trunc(w)) : [],
          String(t[6]),
        ],
  )
  return JSON.stringify({
    nodes: qNodes,
    edges: qEdges,
    turn_restrictions: qTurns,
  })
}

export async function verifyGraphPackIntegrity(pack: OfflineGraphPack): Promise<boolean> {
  if (!pack.sha256 || pack.sha256.length !== 64) return false
  if (!Array.isArray(pack.nodes) || !Array.isArray(pack.edges)) return false
  if (pack.nodes.length !== pack.node_count || pack.edges.length !== pack.edge_count) return false
  const computed = await sha256Hex(canonicalPackPayload(pack))
  return computed === pack.sha256
}

export async function checkStorageQuotaSufficient(
  requiredBytes: number,
): Promise<{ ok: boolean; availableBytes: number | null; warning: string | null }> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return { ok: true, availableBytes: null, warning: null }
    }
    const est = await navigator.storage.estimate()
    if (typeof est.quota !== 'number' || typeof est.usage !== 'number') {
      return { ok: true, availableBytes: null, warning: null }
    }
    const available = Math.max(0, est.quota - est.usage)
    const needed = Math.round(requiredBytes * 1.3)
    if (needed > available) {
      return {
        ok: false,
        availableBytes: available,
        warning: `Insufficient offline storage: need ~${Math.round(needed / 1e6)} MB (with 30% headroom), only ${Math.round(available / 1e6)} MB available.`,
      }
    }
    return { ok: true, availableBytes: available, warning: null }
  } catch {
    return { ok: true, availableBytes: null, warning: null }
  }
}

export function loadDownloadCheckpoint(region: string): DownloadCheckpoint | null {
  try {
    const raw = localStorage.getItem(`${DOWNLOAD_CHECKPOINT_PREFIX}${region}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as DownloadCheckpoint
    if (!parsed || parsed.region !== region || !Array.isArray(parsed.urls)) return null
    return parsed
  } catch {
    return null
  }
}

export function saveDownloadCheckpoint(ckpt: DownloadCheckpoint): void {
  try {
    localStorage.setItem(`${DOWNLOAD_CHECKPOINT_PREFIX}${ckpt.region}`, JSON.stringify(ckpt))
  } catch {
    // Ignore storage restriction
  }
}

export function clearDownloadCheckpoint(region: string): void {
  try {
    localStorage.removeItem(`${DOWNLOAD_CHECKPOINT_PREFIX}${region}`)
  } catch {
    // Ignore
  }
}

export function listDownloadCheckpoints(): DownloadCheckpoint[] {
  const list: DownloadCheckpoint[] = []
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i)
      if (!k || !k.startsWith(DOWNLOAD_CHECKPOINT_PREFIX)) continue
      const ckpt = loadDownloadCheckpoint(k.slice(DOWNLOAD_CHECKPOINT_PREFIX.length))
      if (ckpt) list.push(ckpt)
    }
  } catch {
    // Ignore
  }
  return list
}

export async function pruneObsoleteTileCaches(): Promise<number> {
  if (typeof caches === 'undefined' || typeof caches.keys !== 'function') return 0
  const activePacks = await listStoredRegionPacks().catch(() => [])
  const referenced = new Set(
    activePacks
      .map((m) => m.tileCacheName)
      .filter((name): name is string => typeof name === 'string' && name.length > 0),
  )
  // Also preserve any active paused download checkpoint caches
  for (const ckpt of listDownloadCheckpoints()) {
    if (ckpt.stagedCacheName) referenced.add(ckpt.stagedCacheName)
  }
  const allKeys = await caches.keys()
  let deleted = 0
  for (const key of allKeys) {
    if ((key.startsWith(VERSIONED_TILE_CACHE_PREFIX) || key === 'ner-tiles-v1') && !referenced.has(key)) {
      if (await caches.delete(key).catch(() => false)) {
        deleted += 1
      }
    }
  }
  return deleted
}

function buildPlaceEntriesFromPack(pack: OfflineGraphPack): CachedPlaceRecord[] {
  const nodeMap = new Map<number, [number, number]>()
  for (const [id, lon, lat] of pack.nodes) {
    nodeMap.set(id, [lon, lat])
  }
  const seen = new Set<string>()
  const entries: CachedPlaceRecord[] = []
  for (const edge of pack.edges) {
    const ref = typeof edge[16] === 'string' ? edge[16].trim() : ''
    const name = typeof edge[15] === 'string' ? edge[15].trim() : ''
    const label = ref && name ? `${ref} — ${name}` : ref || name
    if (!label || seen.has(label.toLowerCase())) continue
    const pos = nodeMap.get(edge[1])
    if (!pos) continue
    seen.add(label.toLowerCase())
    entries.push({
      id: `road:${edge[0]}`,
      name: label,
      subtitle: `${pack.region} · Offline corridor`,
      lon: pos[0],
      lat: pos[1],
    })
    if (entries.length >= 250) break
  }
  return entries
}

export async function saveVerifiedRegionPack(
  pack: OfflineGraphPack,
  tileCount: number,
  estimatedBytes: number,
  tileCacheName?: string,
  downloadedBytes?: number,
  extras?: {
    placesCount?: number
    expectedTileUrls?: string[]
    installedProfile?: OfflinePackageProfile
    resourcesStatus?: BundleResourcesStatus
    partialFailureReason?: string | null
  },
): Promise<StoredRegionPackMeta> {
  const valid = await verifyGraphPackIntegrity(pack)
  if (!valid) {
    throw new Error(`Checksum or structural verification failed for region pack '${pack.region}'`)
  }
  const places = buildPlaceEntriesFromPack(pack)
  saveOfflinePlaceIndex(places)

  let blockedCount = 0
  let elevatedCount = 0
  for (const e of pack.edges) {
    if (e[8]) blockedCount += 1
    else if (typeof e[6] === 'number' && e[6] >= 0.7) elevatedCount += 1
  }

  const nowIso = new Date().toISOString()
  const meta: StoredRegionPackMeta = {
    region: pack.region,
    generation: pack.generation,
    revision: pack.revision,
    sha256: pack.sha256,
    nodeCount: pack.node_count,
    edgeCount: pack.edge_count,
    tileCount,
    tileCacheName,
    expectedTileUrls: extras?.expectedTileUrls,
    installedProfile: extras?.installedProfile ?? 'maps_only',
    resourcesStatus: extras?.resourcesStatus,
    partialFailureReason: extras?.partialFailureReason ?? null,
    estimatedBytes,
    downloadedBytes: downloadedBytes ?? estimatedBytes,
    downloadedAt: nowIso,
    validUntil: pack.valid_until,
    lastUsedAt: nowIso,
    searchEntriesCount: places.length,
    placesCount: extras?.placesCount,
    hasLightAndDarkStyles: true,
  }
  const snapshot: CachedHazardSnapshot = {
    region: pack.region,
    generation: pack.generation,
    revision: pack.revision,
    cachedAt: nowIso,
    blockedCount,
    elevatedCount,
    roadsSample: [],
  }
  const db = await openOfflineDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([PACKS_STORE, SNAPSHOT_STORE], 'readwrite')
    tx.objectStore(PACKS_STORE).put({ region: pack.region, meta, graph: pack } satisfies StoredRegionPack)
    tx.objectStore(SNAPSHOT_STORE).put(snapshot)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
  return meta
}

export async function loadRegionPack(region: string): Promise<StoredRegionPack | null> {
  const db = await openOfflineDb()
  const rec = await new Promise<StoredRegionPack | undefined>((resolve, reject) => {
    const tx = db.transaction(PACKS_STORE, 'readonly')
    const req = tx.objectStore(PACKS_STORE).get(region)
    req.onsuccess = () => resolve(req.result as StoredRegionPack | undefined)
    req.onerror = () => reject(req.error)
  })
  db.close()
  return rec ?? null
}

export async function loadHazardSnapshot(region: string): Promise<CachedHazardSnapshot | null> {
  const db = await openOfflineDb()
  const rec = await new Promise<CachedHazardSnapshot | undefined>((resolve, reject) => {
    const tx = db.transaction(SNAPSHOT_STORE, 'readonly')
    const req = tx.objectStore(SNAPSHOT_STORE).get(region)
    req.onsuccess = () => resolve(req.result as CachedHazardSnapshot | undefined)
    req.onerror = () => reject(req.error)
  })
  db.close()
  return rec ?? null
}

export async function listStoredRegionPacks(): Promise<StoredRegionPackMeta[]> {
  const db = await openOfflineDb()
  const rows = await new Promise<StoredRegionPack[]>((resolve, reject) => {
    const tx = db.transaction(PACKS_STORE, 'readonly')
    const req = tx.objectStore(PACKS_STORE).getAll()
    req.onsuccess = () => resolve((req.result as StoredRegionPack[]) || [])
    req.onerror = () => reject(req.error)
  })
  db.close()
  return rows.map((r) => r.meta).sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt))
}

export async function deleteRegionPack(region: string): Promise<void> {
  clearDownloadCheckpoint(region)
  const db = await openOfflineDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([PACKS_STORE, SNAPSHOT_STORE], 'readwrite')
    tx.objectStore(PACKS_STORE).delete(region)
    tx.objectStore(SNAPSHOT_STORE).delete(region)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
  await pruneObsoleteTileCaches()
}

export function parseRetryAfterMs(headerVal: string | null, attempt: number): number {
  if (headerVal) {
    const sec = Number(headerVal)
    if (Number.isFinite(sec) && sec >= 0) {
      return Math.min(65_000, Math.max(1000, Math.round(sec * 1000)))
    }
    const ts = Date.parse(headerVal)
    if (Number.isFinite(ts)) {
      return Math.min(65_000, Math.max(1000, ts - Date.now()))
    }
  }
  const base = Math.min(30_000, 1500 * 2 ** Math.min(5, attempt))
  return base + Math.round(Math.random() * 400)
}

export function saveVerifiedRegionPackPlacesCount(region: string, placesCount: number): void {
  try {
    localStorage.setItem(`routeshield_places_count_${region}`, String(placesCount))
  } catch {
    // Ignore
  }
}

async function fetchAndStoreEssentialPlaces(
  region: string,
  signal?: AbortSignal,
  requirePlaces = false,
): Promise<{ count: number; bytes: number; version: string } | null> {
  try {
    const res = await fetch(`/api/v1/offline-places?region=${encodeURIComponent(region)}`, { signal })
    if (!res.ok) {
      if (requirePlaces) {
        throw new Error(`Essential services bundle HTTP ${res.status} for '${region}'`)
      }
      return null
    }
    const rawText = await res.text()
    const payload = JSON.parse(rawText) as {
      version?: string
      region?: string
      count?: number
      sha256?: string
      emergency_contacts?: EmergencyDirectoryBundle
      places?: EssentialPlaceRecord[]
    }
    if (payload.region !== region || (payload.version !== '5.0' && payload.version !== '5.1') || !Array.isArray(payload.places) || payload.count !== payload.places.length || !/^[a-f0-9]{64}$/i.test(payload.sha256 ?? '')) {
      throw new Error(`Integrity check failed for essential places manifest '${region}'`)
    }
    const ver = payload.version === '5.0' ? '5.0' : '5.1'
    const expectedSha = await sha256PlacesHex(payload.places, payload.emergency_contacts, ver)
    if (payload.sha256 !== expectedSha) {
      throw new Error(`Integrity check failed for essential places bundle '${region}'`)
    }
    signal?.throwIfAborted()
    if (payload.emergency_contacts) {
      saveEmergencyDirectory(payload.emergency_contacts)
    } else if (requirePlaces) {
      throw new Error(`Essential services bundle missing verified emergency contacts for '${region}'`)
    }
    await saveEssentialPlacesBundle({
      region,
      version: ver,
      sha256: payload.sha256 ?? expectedSha,
      count: payload.places.length,
      downloadedAt: new Date().toISOString(),
      places: payload.places,
    })
    saveVerifiedRegionPackPlacesCount(region, payload.places.length)
    return { count: payload.places.length, bytes: rawText.length, version: ver }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    if (err instanceof Error && err.message.includes('Integrity')) throw err
    if (requirePlaces) {
      throw err instanceof Error ? err : new Error(`Essential services download failed for '${region}'`)
    }
    return null
  }
}

export async function retryEssentialPlacesForRegion(
  region: string,
  signal?: AbortSignal,
): Promise<{ count: number; bytes: number; meta: StoredRegionPackMeta | null }> {
  const res = await fetchAndStoreEssentialPlaces(region, signal, true)
  if (!res) {
    throw new Error(`Essential services download failed for '${region}'`)
  }
  const existing = await loadRegionPack(region).catch(() => null)
  let updatedMeta: StoredRegionPackMeta | null = null
  if (existing) {
    updatedMeta = {
      ...existing.meta,
      placesCount: res.count,
      downloadedBytes: (existing.meta.downloadedBytes ?? existing.meta.estimatedBytes) + res.bytes,
      installedProfile:
        existing.meta.installedProfile === 'complete_offline_package'
          ? 'complete_offline_package'
          : 'maps_essential_services',
      partialFailureReason: null,
      resourcesStatus: {
        graph: existing.meta.resourcesStatus?.graph ?? 'verified',
        tiles: existing.meta.resourcesStatus?.tiles ?? 'verified',
        places: 'verified',
        emergencyContacts: 'verified',
        classifier: existing.meta.resourcesStatus?.classifier ?? 'verified',
        localAi: existing.meta.resourcesStatus?.localAi ?? 'not_selected',
        voice: existing.meta.resourcesStatus?.voice ?? 'not_selected',
      },
    }
    const db = await openOfflineDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PACKS_STORE, 'readwrite')
      tx.objectStore(PACKS_STORE).put({ ...existing, meta: updatedMeta })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  }
  return { count: res.count, bytes: res.bytes, meta: updatedMeta }
}

export async function downloadRegionalOfflineBundle(
  region: string,
  options: {
    signal?: AbortSignal
    onProgress?: (p: PackDownloadProgress) => void
    fetchTiles?: boolean
    resumable?: boolean
    maxTransientRetries?: number
    keepStagingOnAbort?: boolean
    profile?: OfflinePackageProfile
    requireEssentialPlaces?: boolean
  } = {},
): Promise<StoredRegionPackMeta> {
  const emit = (
    phase: PackDownloadProgress['phase'],
    doneTiles: number,
    totalTiles: number,
    message: string,
    extra: Partial<PackDownloadProgress> = {},
  ) => options.onProgress?.({ region, phase, doneTiles, totalTiles, message, ...extra })

  const maxTransientRetries = options.maxTransientRetries ?? (options.resumable ? 4 : 0)

  emit('quota_check', 0, 1, 'Checking regional manifest and available storage...')
  const manifestRes = await fetch(`/api/v1/offline-tiles?region=${encodeURIComponent(region)}`, {
    signal: options.signal,
  })
  if (!manifestRes.ok) {
    throw new Error(`Manifest fetch failed (HTTP ${manifestRes.status})`)
  }
  const manifest = (await manifestRes.json()) as {
    generation: number
    region: string
    urls: string[]
    estimated_bytes?: number
  }
  if (manifest.region !== region || !Number.isInteger(manifest.generation) || manifest.generation < 1 || !Array.isArray(manifest.urls) || (manifest.estimated_bytes !== undefined && (!Number.isFinite(manifest.estimated_bytes) || manifest.estimated_bytes < 0)) || (options.fetchTiles !== false && (manifest.urls.length === 0 || typeof caches === 'undefined')) || manifest.urls.some(u => typeof u !== 'string' || !/^\/api\/v1\/tiles\/\d+\/\d+\/\d+\.pbf$/.test(u))) {
    throw new Error(`Invalid or unavailable tile manifest for '${region}'`)
  }
  const estBytes = (manifest.estimated_bytes ?? manifest.urls.length * 14_000) + 6_000_000
  const quota = await checkStorageQuotaSufficient(estBytes)
  if (!quota.ok) {
    throw new Error(quota.warning || 'Insufficient offline storage quota')
  }

  emit('downloading_graph', 0, manifest.urls.length, `Downloading routable road graph (${region})...`)
  const graphRes = await fetch(`/api/v1/offline-graph?region=${encodeURIComponent(region)}`, {
    signal: options.signal,
  })
  if (!graphRes.ok) {
    throw new Error(`Graph pack fetch failed (HTTP ${graphRes.status})`)
  }
  const graphBytesHeader = Number(graphRes.headers.get('content-length') || 0)
  const pack = (await graphRes.json()) as OfflineGraphPack
  if (pack.region !== region) throw new Error(`Graph region mismatch for ${region}`)
  if (pack.generation !== manifest.generation) {
    throw new Error(
      `Generation mismatch between tile manifest (${manifest.generation}) and graph (${pack.generation}); retry download.`,
    )
  }

  emit('verifying_sha256', 0, manifest.urls.length, 'Verifying SHA-256 pack integrity...')
  const valid = await verifyGraphPackIntegrity(pack)
  if (!valid) {
    throw new Error(`SHA-256 verification failed for offline graph '${region}'`)
  }

  const graphBytes = graphBytesHeader > 0 ? graphBytesHeader : Math.max(pack.edge_count * 160, 4096)
  const totalEstimatedBytes = graphBytes + (manifest.estimated_bytes ?? manifest.urls.length * 14_000)
  let downloadedBytes = graphBytes
  let downloadedTiles = 0

  // Restore resumable checkpoint only when generation matches cleanly
  const existingCkpt = options.resumable ? loadDownloadCheckpoint(region) : null
  const reuseCheckpoint =
    existingCkpt &&
    existingCkpt.generation === pack.generation &&
    existingCkpt.revision === pack.revision &&
    Boolean(existingCkpt.stagedCacheName)

  const nonce =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : String(Date.now())
  let stagedCacheName: string | undefined = reuseCheckpoint
    ? existingCkpt.stagedCacheName
    : `${VERSIONED_TILE_CACHE_PREFIX}${pack.generation}-${region}-r${pack.revision}-${nonce}`

  const completedSet = new Set<string>(reuseCheckpoint ? existingCkpt.completedUrls : [])
  if (reuseCheckpoint && existingCkpt.downloadedBytes > downloadedBytes) {
    downloadedBytes = existingCkpt.downloadedBytes
  }
  let promoted = false
  let abortedForPause = false

  try {
    if (options.fetchTiles !== false && manifest.urls.length > 0 && typeof caches !== 'undefined') {
      const cache = await caches.open(stagedCacheName)
      const concurrency = 4
      const pendingUrls: string[] = []
      for (const rawPath of manifest.urls) {
        const cacheKey = rawPath.split('?')[0]
        const alreadyInStage = completedSet.has(cacheKey) && (await cache.match(cacheKey))
        if (alreadyInStage) {
          downloadedTiles += 1
        } else {
          pendingUrls.push(rawPath)
        }
      }

      if (downloadedTiles > 0) {
        emit(
          'downloading_tiles',
          downloadedTiles,
          manifest.urls.length,
          `Resuming cached tiles (${downloadedTiles}/${manifest.urls.length} already stored)...`,
          { downloadedBytes, totalBytes: totalEstimatedBytes },
        )
      }

      let idx = 0
      const flushCkpt = () => {
        if (!options.resumable || !stagedCacheName) return
        saveDownloadCheckpoint({
          region,
          generation: pack.generation,
          revision: pack.revision,
          stagedCacheName,
          urls: manifest.urls,
          completedUrls: Array.from(completedSet),
          downloadedBytes,
          estimatedBytes: totalEstimatedBytes,
          updatedAt: new Date().toISOString(),
        })
      }

      const fetchSingleTile = async (rawPath: string) => {
        const cacheKey = rawPath.split('?')[0]
        const tileUrl = `${rawPath}?generation=${pack.generation}`
        let attempt = 0
        while (true) {
          if (options.signal?.aborted) {
            abortedForPause = true
            throw new DOMException('Download paused or cancelled', 'AbortError')
          }
          try {
            const res = await fetch(tileUrl, { signal: options.signal, cache: 'reload' })
            if (res.status === 409) {
              throw new Error(`Server map generation changed during download for '${region}'. Retry download.`)
            }
            if (res.status === 429 || res.status >= 500) {
              if (attempt >= maxTransientRetries) {
                throw new Error(`Tile download failed (HTTP ${res.status}) for ${rawPath}`)
              }
              const waitMs = parseRetryAfterMs(res.headers.get('retry-after'), attempt)
              emit(
                'waiting_retry',
                downloadedTiles,
                manifest.urls.length,
                res.status === 429
                  ? `Rate limit reached; automatically retrying in ${Math.ceil(waitMs / 1000)}s...`
                  : `Temporary server issue (HTTP ${res.status}); retrying in ${Math.ceil(waitMs / 1000)}s...`,
                { downloadedBytes, totalBytes: totalEstimatedBytes, retryInSec: Math.ceil(waitMs / 1000) },
              )
              attempt += 1
              await new Promise<void>((resolve, reject) => {
                const cancel = () => {
                  clearTimeout(t)
                  options.signal?.removeEventListener('abort', cancel)
                  abortedForPause = true
                  reject(new DOMException('Download paused or cancelled', 'AbortError'))
                }
                const t = setTimeout(() => {
                  options.signal?.removeEventListener('abort', cancel)
                  resolve()
                }, waitMs)
                if (options.signal?.aborted) cancel()
                else options.signal?.addEventListener('abort', cancel, { once: true })
              })
              continue
            }
            if (!res.ok) {
              throw new Error(`Tile download failed (HTTP ${res.status}) for ${rawPath}`)
            }
            const ct = (res.headers.get('content-type') || '').toLowerCase()
            if (ct.includes('text/html') || ct.includes('application/json')) {
              throw new Error(`Unexpected non-tile payload (${ct}) received for ${rawPath}`)
            }
            const buf = await res.clone().arrayBuffer()
            // Note: valid Mapbox Vector Tiles on bounding-box edges with 0 features legitimately return 0 bytes (application/x-protobuf).
            await cache.put(cacheKey, res.clone())
            completedSet.add(cacheKey)
            downloadedBytes += buf.byteLength
            downloadedTiles += 1
            if (downloadedTiles % 4 === 0 || downloadedTiles === manifest.urls.length) {
              flushCkpt()
              emit(
                'downloading_tiles',
                downloadedTiles,
                manifest.urls.length,
                `Caching map tiles (${downloadedTiles}/${manifest.urls.length})...`,
                { downloadedBytes, totalBytes: totalEstimatedBytes },
              )
            }
            return
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              abortedForPause = true
              flushCkpt()
              throw err
            }
            const isNetworkErr = err instanceof TypeError
            if (isNetworkErr && attempt < maxTransientRetries) {
              const waitMs = parseRetryAfterMs(null, attempt)
              emit(
                'waiting_retry',
                downloadedTiles,
                manifest.urls.length,
                `Connection interrupted; retrying in ${Math.ceil(waitMs / 1000)}s...`,
                { downloadedBytes, totalBytes: totalEstimatedBytes, retryInSec: Math.ceil(waitMs / 1000) },
              )
              attempt += 1
              await new Promise<void>((resolve, reject) => {
                const cancel = () => {
                  clearTimeout(t)
                  options.signal?.removeEventListener('abort', cancel)
                  abortedForPause = true
                  reject(new DOMException('Download paused or cancelled', 'AbortError'))
                }
                const t = setTimeout(() => {
                  options.signal?.removeEventListener('abort', cancel)
                  resolve()
                }, waitMs)
                if (options.signal?.aborted) cancel()
                else options.signal?.addEventListener('abort', cancel, { once: true })
              })
              continue
            }
            flushCkpt()
            throw err
          }
        }
      }

      let workerFailed = false
      const worker = async () => {
        try {
          while (!workerFailed && idx < pendingUrls.length) {
            const nextPath = pendingUrls[idx++]
            await fetchSingleTile(nextPath)
          }
        } catch (err) {
          workerFailed = true
          throw err
        }
      }
      const results = await Promise.allSettled(Array.from({ length: Math.min(concurrency, Math.max(1, pendingUrls.length)) }, () => worker()))
      const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
      if (failed) throw failed.reason

      const verifiedAll = await Promise.all(manifest.urls.map((u) => cache.match(u.split('?')[0])))
      if (!verifiedAll.every(Boolean)) {
        throw new Error(`Offline tile pack completeness check failed for '${region}'`)
      }
    }

    options.signal?.throwIfAborted()
    emit('committing', downloadedTiles, manifest.urls.length, 'Downloading essential services & activating package...', {
      downloadedBytes,
      totalBytes: totalEstimatedBytes,
    })
    const requestedProfile: OfflinePackageProfile = options.profile ?? 'maps_essential_services'
    const requireEssential =
      options.requireEssentialPlaces === true ||
      options.profile === 'maps_essential_services' ||
      options.profile === 'complete_offline_package'

    const tileKeys = manifest.urls.map((u) => u.split('?')[0])
    const clfCheck = await verifyClassifierReadiness().catch(() => ({ ready: false, detail: 'Missing classifier' }))
    const localAiCheck = await getVerifiedLocalAiRuntimeState().catch(() => ({
      ready: false,
      detail: 'Not installed',
      weightsCached: false,
      selfTestPassed: false,
    }))

    let placesResult: { count: number; bytes: number; version: string } | null = null
    let placesErr: Error | null = null
    if (options.profile !== 'maps_only') {
      try {
        placesResult = await fetchAndStoreEssentialPlaces(region, options.signal, requireEssential)
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err
        if (err instanceof Error && err.message.includes('Integrity')) throw err
        placesErr = err instanceof Error ? err : new Error('Essential places download failed')
      }
    }

    options.signal?.throwIfAborted()
    if (placesErr && requireEssential) {
      // Preserve verified tiles & graph as maps_only partial package (NEVER mark complete!) so user can retry ONLY missing places.
      const partialMeta = await saveVerifiedRegionPack(
        pack,
        manifest.urls.length,
        totalEstimatedBytes,
        stagedCacheName,
        downloadedBytes,
        {
          placesCount: 0,
          expectedTileUrls: tileKeys,
          installedProfile: 'maps_only',
          partialFailureReason: placesErr.message,
          resourcesStatus: {
            graph: 'verified',
            tiles: options.fetchTiles === false ? 'not_selected' : 'verified',
            places: 'failed',
            emergencyContacts: loadEmergencyDirectory().national.length > 0 ? 'verified' : 'failed',
            classifier: clfCheck.ready ? 'verified' : 'missing',
            localAi: localAiCheck.ready ? 'verified' : 'not_selected',
            voice: 'not_selected',
          },
        },
      )
      promoted = true
      clearDownloadCheckpoint(region)
      await pruneObsoleteTileCaches()
      void partialMeta
      throw new Error(
        `Maps cached for '${region}', but essential services download failed (${placesErr.message}). Package is PARTIAL (maps_only); retry missing resources.`,
      )
    }

    if (placesResult) {
      downloadedBytes += placesResult.bytes
    }
    const effectiveProfile: OfflinePackageProfile = placesResult
      ? requestedProfile === 'complete_offline_package'
        ? 'complete_offline_package'
        : 'maps_essential_services'
      : 'maps_only'

    const meta = await saveVerifiedRegionPack(
      pack,
      manifest.urls.length,
      totalEstimatedBytes,
      stagedCacheName,
      downloadedBytes,
      {
        placesCount: placesResult?.count ?? 0,
        expectedTileUrls: tileKeys,
        installedProfile: effectiveProfile,
        partialFailureReason: null,
        resourcesStatus: {
          graph: 'verified',
          tiles: options.fetchTiles === false ? 'not_selected' : 'verified',
          places: placesResult ? 'verified' : options.profile === 'maps_only' ? 'not_selected' : 'missing',
          emergencyContacts:
            placesResult && loadEmergencyDirectory().national.length > 0
              ? 'verified'
              : options.profile === 'maps_only'
                ? 'not_selected'
                : 'missing',
          classifier: clfCheck.ready ? 'verified' : 'missing',
          localAi: localAiCheck.ready ? 'verified' : 'not_selected',
          voice: 'not_selected',
        },
      },
    )
    promoted = true
    clearDownloadCheckpoint(region)
    await pruneObsoleteTileCaches()
    await syncOfflineJunctionsAndImagery().catch(() => ({ junctions: [], imagery: [] }))
    emit(
      'done',
      downloadedTiles,
      manifest.urls.length,
      `Offline pack '${region}' ready (${meta.edgeCount.toLocaleString()} road edges · ${effectiveProfile})`,
      { downloadedBytes, totalBytes: totalEstimatedBytes },
    )
    return meta
  } finally {
    const keepStaged = Boolean(options.keepStagingOnAbort && (abortedForPause || options.signal?.aborted))
    if (!promoted && !keepStaged && stagedCacheName && typeof caches !== 'undefined' && typeof caches.delete === 'function') {
      await caches.delete(stagedCacheName).catch(() => false)
    }
  }
}

export async function runOfflineReadinessCheck(serverStatus?: {
  generation?: number
  weather_at?: string | null
} | null, region?: string): Promise<OfflineReadinessReport> {
  const installed = (await listStoredRegionPacks().catch(() => [])).filter(m => !region || m.region === region)
  const checkpoints = listDownloadCheckpoints().filter(m => !region || m.region === region)
  const swReady =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    Boolean(navigator.serviceWorker.controller)
  let storagePersisted: boolean | null = null
  let availableBytes: number | null = null
  let usedBytes: number | null = null
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      storagePersisted = await navigator.storage.persisted()
    }
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate()
      usedBytes = typeof est.usage === 'number' ? est.usage : null
      availableBytes =
        typeof est.quota === 'number' && typeof est.usage === 'number' ? Math.max(0, est.quota - est.usage) : null
    }
  } catch {
    // Ignore unsupported storage inspection
  }

  let integrityFailed = false
  let tileIncomplete = false
  let updateRecommended = false
  let generationConsistent = true
  let placesCorrupted = false
  const partialResourcesMissing: string[] = []

  for (const meta of installed) {
    const full = await loadRegionPack(meta.region).catch(() => null)
    if (!full || !(await verifyGraphPackIntegrity(full.graph).catch(() => false))) {
      integrityFailed = true
      partialResourcesMissing.push(`Routing graph (${meta.region})`)
    }
    if (!meta.tileCacheName || typeof caches === 'undefined' || meta.tileCount <= 0 || meta.resourcesStatus?.tiles === 'not_selected') {
      tileIncomplete = true
      partialResourcesMissing.push(`Map tiles unavailable (${meta.region})`)
    } else {
      const hasCache = await Promise.resolve().then(() => caches.has(meta.tileCacheName!)).catch(() => false)
      if (!hasCache) {
        tileIncomplete = true
        partialResourcesMissing.push(`Map tile cache (${meta.region})`)
      } else {
        const cache = await caches.open(meta.tileCacheName)
        if (Array.isArray(meta.expectedTileUrls) && meta.expectedTileUrls.length > 0) {
          const matches = await Promise.all(
            meta.expectedTileUrls.map((u) => cache.match(u.split('?')[0]).catch(() => undefined)),
          )
          if (!matches.every(Boolean)) {
            tileIncomplete = true
            partialResourcesMissing.push(`Missing cached map tiles (${meta.region})`)
          }
        } else if (meta.tileCount > 0 && typeof cache.keys === 'function') {
          const cachedKeys = await cache.keys().catch(() => [])
          if (cachedKeys.length < meta.tileCount) {
            tileIncomplete = true
            partialResourcesMissing.push(`Incomplete map tiles (${cachedKeys.length}/${meta.tileCount} in ${meta.region})`)
          }
        }
      }
    }
    if (meta.edgeCount <= 0) partialResourcesMissing.push(`Empty routing graph (${meta.region})`)
    if (meta.partialFailureReason || meta.resourcesStatus?.places === 'failed') {
      partialResourcesMissing.push(`Essential services (${meta.region})`)
    }
    if (Number.isFinite(Date.parse(meta.validUntil)) && Date.parse(meta.validUntil) <= Date.now()) {
      updateRecommended = true
    }
    if (serverStatus?.generation && serverStatus.generation > 0 && meta.generation !== serverStatus.generation) {
      generationConsistent = false
      updateRecommended = true
    }
  }

  const placeBundles = (await listEssentialPlacesBundles().catch(() => [])).filter(b => !region || b.region === region)
  const emergencyDir = loadEmergencyDirectory()
  let verifiedPlacesCount = 0
  for (const b of placeBundles) {
    const ver = b.version === '5.0' ? '5.0' : '5.1'
    const digest = await sha256PlacesHex(b.places, emergencyDir, ver).catch(() => '')
    if ((b.version !== '5.0' && b.version !== '5.1') || !Array.isArray(b.places) || b.count !== b.places.length || !b.sha256 || !/^[a-f0-9]{64}$/i.test(b.sha256) || b.sha256 !== digest) {
      placesCorrupted = true
      integrityFailed = true
      partialResourcesMissing.push(`Corrupted essential places bundle (${b.region})`)
    }
  }

  const mergedPlaces = placesCorrupted
    ? { places: [], regions: [], bundleCount: 0 }
    : await loadAllEssentialPlacesMerged().catch(() => ({ places: [], regions: [], bundleCount: 0 }))
  verifiedPlacesCount = region ? (placesCorrupted ? 0 : placeBundles.reduce((total, b) => total + b.places.length, 0)) : mergedPlaces.places.length
  const placesInstalled = !placesCorrupted && verifiedPlacesCount > 0

  const classifierState = await verifyClassifierReadiness().catch(() => ({
    ready: false,
    detail: 'Classifier verification failed',
  }))
  const localSlmState = await getVerifiedLocalAiRuntimeState().catch(() => ({
    ready: false,
    detail: 'Local generative AI model not installed',
    weightsCached: false,
    selfTestPassed: false,
  }))
  const aiAssistantReady = localSlmState.ready
  const primaryProfile: OfflinePackageProfile | 'none' =
    installed.length === 0
      ? 'none'
      : installed.some((m) => m.installedProfile === 'complete_offline_package') && placesInstalled
        ? 'complete_offline_package'
        : placesInstalled || installed.some((m) => m.installedProfile === 'maps_essential_services')
          ? 'maps_essential_services'
          : 'maps_only'

  const expectsPlacesMissing = installed.some(
    (m) =>
      (m.installedProfile === 'maps_essential_services' || m.installedProfile === 'complete_offline_package') &&
      !placesInstalled,
  )

  const mapsInstalled = installed.length > 0 && !tileIncomplete
  const routingAvailable = installed.some((m) => m.edgeCount > 0) && !integrityFailed
  const searchAvailable = (getOfflinePlaceIndexCount() > 0 || placesInstalled) && !placesCorrupted
  const downloadIncomplete =
    checkpoints.length > 0 ||
    (installed.length > 0 && tileIncomplete) ||
    expectsPlacesMissing ||
    partialResourcesMissing.length > 0
  const storageInsufficient = availableBytes !== null && availableBytes < 5_000_000 && installed.length === 0

  const latestDownloaded = installed[0]?.downloadedAt ?? null
  const cachedHazardAgeMinutes = latestDownloaded
    ? Math.max(0, Math.round((Date.now() - Date.parse(latestDownloaded)) / 60_000))
    : null

  let status: OfflineReadinessStatus = 'ready'
  let headline =
    primaryProfile === 'maps_only'
      ? 'Maps-only offline routing ready (essential services not downloaded)'
      : 'Ready to navigate offline'
  if (integrityFailed || placesCorrupted) {
    status = 'integrity_failed'
    headline = 'Package integrity failed — re-download affected region'
  } else if (installed.length === 0 && checkpoints.length === 0) {
    status = storageInsufficient ? 'storage_insufficient' : 'not_installed'
    headline = storageInsufficient ? 'Storage insufficient for offline packs' : 'No offline maps installed'
  } else if (downloadIncomplete) {
    status = 'incomplete'
    headline =
      partialResourcesMissing.length > 0
        ? `Partially ready — retry missing resources (${partialResourcesMissing[0]})`
        : 'Download incomplete — resume pending region resources'
  } else if (updateRecommended) {
    status = 'update_recommended'
    headline = 'Offline maps usable; update recommended'
  }

  const checks = [
    {
      label: 'Maps & tile entries cached',
      ok: mapsInstalled,
      detail: mapsInstalled
        ? `${installed.length} region package(s) · tile entries verified`
        : tileIncomplete
          ? 'One or more cached vector tile entries missing'
          : 'Download Northeast or state pack',
    },
    {
      label: 'Offline routing available',
      ok: routingAvailable,
      detail: routingAvailable
        ? `${installed[0].edgeCount.toLocaleString()} directed edges (Web Worker A*)`
        : 'No verified routing graph stored',
    },
    {
      label: 'Offline place search',
      ok: searchAvailable,
      detail: `${getOfflinePlaceIndexCount()} hubs & road entries indexed`,
    },
    {
      label: 'Cryptographic integrity & generation',
      ok: !integrityFailed && !placesCorrupted && generationConsistent && !tileIncomplete,
      detail:
        integrityFailed || placesCorrupted
          ? 'SHA-256 verification failed on graph or places bundle'
          : generationConsistent
            ? 'SHA-256 verified · Light/Dark styles ready'
            : `Local gen differs from live server gen ${serverStatus?.generation ?? '?'}`,
    },
    {
      label: 'Service Worker asset cache',
      ok: swReady,
      detail: swReady ? 'App shell & vector tile interceptor active' : 'Online reload needed to activate Service Worker',
    },
    {
      label: 'Essential services & emergency contacts',
      ok: placesInstalled && emergencyDir.national.length > 0,
      detail: placesCorrupted
        ? 'Essential places checksum mismatch — re-download required'
        : placesInstalled
          ? `${verifiedPlacesCount.toLocaleString()} essential places & official 112/SEOC contacts SHA-256 verified`
          : 'Maps-only install: essential services DB not yet downloaded',
    },
    {
      label: 'Trained local assistant classifier',
      ok: classifierState.ready,
      detail: classifierState.detail,
    },
    {
      label: 'Local generative AI (ONNX/WebGPU)',
      ok: aiAssistantReady,
      detail: localSlmState.detail,
    },
  ]

  const voiceCaps = inspectOfflineVoiceCapabilities()
  checks.push({
    label: 'Offline speech & voice guidance',
    ok: voiceCaps.offlineLocalVoiceAvailable,
    detail: voiceCaps.capabilityNote,
  })

  return {
    status,
    headline,
    installedProfile: primaryProfile,
    mapsInstalled,
    routingAvailable,
    searchAvailable,
    placesInstalled,
    placesCount: verifiedPlacesCount,
    placesCorrupted,
    classifierReady: classifierState.ready,
    classifierDetail: classifierState.detail,
    aiAssistantReady,
    aiAssistantDetail: localSlmState.detail,
    updateRecommended,
    downloadIncomplete,
    storageInsufficient,
    integrityFailed,
    serviceWorkerReady: swReady,
    storagePersisted,
    availableBytes,
    usedBytes,
    partialResourcesMissing,
    installedRegions: installed,
    lastUpdatedAt: latestDownloaded,
    cachedHazardAgeMinutes,
    generationConsistent,
    checks,
    capabilities: {
      maps: mapsInstalled,
      routing: routingAvailable,
      geographicSearch: searchAvailable,
      emergencyContacts: emergencyDir.national.length > 0,
      essentialServicesDb: placesInstalled && !placesCorrupted,
      intentClassifier: classifierState.ready,
      conversationalModel: aiAssistantReady,
      voiceRecognition: voiceCaps.browserSttGuaranteedOffline,
      textToSpeech: voiceCaps.offlineLocalVoiceAvailable,
    },
  }
}

export async function repairEssentialPlacesStore(region = 'ner-all'): Promise<{ count: number; bytes: number }> {
  const existing = await listEssentialPlacesBundles().catch(() => [])
  for (const b of existing) {
    await deleteEssentialPlacesBundle(b.region).catch(() => {})
  }
  const res = await fetchAndStoreEssentialPlaces(region, undefined, true)
  if (!res) {
    throw new Error(`Unable to repair essential places database for '${region}'`)
  }
  return { count: res.count, bytes: res.bytes }
}
