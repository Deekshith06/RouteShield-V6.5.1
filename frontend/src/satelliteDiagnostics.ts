export type ConstellationId =
  | 'GPS'
  | 'IRNSS'
  | 'GLONASS'
  | 'GALILEO'
  | 'BEIDOU'
  | 'QZSS'
  | 'SBAS'
  | 'UNKNOWN'

export interface SatelliteObservation {
  svid: number
  constellation: ConstellationId
  azimuthDeg: number
  elevationDeg: number
  cn0DbHz: number | null
  usedInFix: boolean
  hasEphemeris?: boolean
  hasAlmanac?: boolean
  carrierFreqHz?: number | null
}

export type SatelliteDataSource =
  | 'unavailable_browser'
  | 'android_companion_imported'
  | 'android_companion_live'
  | 'simulated_test'

export interface SatelliteDiagnosticSnapshot {
  source: SatelliteDataSource
  deviceName: string | null
  measurementTimestampMs: number | null
  ttffMs: number | null
  supportedConstellations: ConstellationId[]
  satellites: SatelliteObservation[]
  rawMeasurementCount: number | null
  notes: string
}

export const CONSTELLATION_LABELS: Record<ConstellationId, string> = {
  GPS: 'GPS (US)',
  IRNSS: 'NavIC / IRNSS (IN)',
  GLONASS: 'GLONASS (RU)',
  GALILEO: 'Galileo (EU)',
  BEIDOU: 'BeiDou (CN)',
  QZSS: 'QZSS (JP)',
  SBAS: 'SBAS',
  UNKNOWN: 'Other',
}

export const CONSTELLATION_COLORS: Record<ConstellationId, string> = {
  GPS: '#2F5D8A',
  IRNSS: '#00A896',
  GLONASS: '#B45309',
  GALILEO: '#028090',
  BEIDOU: '#475569',
  QZSS: '#0E7490',
  SBAS: '#64748B',
  UNKNOWN: '#94A3B8',
}

export const UNAVAILABLE_BROWSER_SNAPSHOT: SatelliteDiagnosticSnapshot = {
  source: 'unavailable_browser',
  deviceName: null,
  measurementTimestampMs: null,
  ttffMs: null,
  supportedConstellations: [],
  satellites: [],
  rawMeasurementCount: null,
  notes:
    'Standard web browsers expose coordinates and accuracy estimates only — not individual GNSS satellite ephemerides, C/N0, or NavIC constellation locks. Connect or import an Android GNSS Companion diagnostic snapshot to view genuine satellite data.',
}

const VALID_CONSTELLATIONS = new Set<ConstellationId>([
  'GPS',
  'IRNSS',
  'GLONASS',
  'GALILEO',
  'BEIDOU',
  'QZSS',
  'SBAS',
  'UNKNOWN',
])

function normalizeConstellation(raw: unknown): ConstellationId {
  if (typeof raw !== 'string') return 'UNKNOWN'
  const up = raw.trim().toUpperCase()
  if (up === 'NAVIC' || up === 'IRNSS') return 'IRNSS'
  if (VALID_CONSTELLATIONS.has(up as ConstellationId)) return up as ConstellationId
  return 'UNKNOWN'
}

export function parseAndroidCompanionDiagnosticJson(rawJson: string): SatelliteDiagnosticSnapshot {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw new Error('Selected file is not valid JSON.')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Unexpected diagnostic JSON structure.')
  }
  const obj = parsed as Record<string, unknown>
  const packet =
    typeof obj.lastPacket === 'object' && obj.lastPacket !== null
      ? (obj.lastPacket as Record<string, unknown>)
      : null
  const nativeMeta =
    typeof obj.nativeGnss === 'object' && obj.nativeGnss !== null
      ? (obj.nativeGnss as Record<string, unknown>)
      : obj

  const rawSats = Array.isArray(nativeMeta.satellites)
    ? nativeMeta.satellites
    : Array.isArray(obj.satellites)
      ? obj.satellites
      : []

  const satellites: SatelliteObservation[] = []
  for (const item of rawSats) {
    if (typeof item !== 'object' || item === null) continue
    const s = item as Record<string, unknown>
    const svid = typeof s.svid === 'number' && Number.isFinite(s.svid) ? Math.trunc(s.svid) : null
    const az = typeof s.azimuthDeg === 'number' && Number.isFinite(s.azimuthDeg) ? s.azimuthDeg : null
    const el = typeof s.elevationDeg === 'number' && Number.isFinite(s.elevationDeg) ? s.elevationDeg : null
    if (svid === null || az === null || el === null) continue
    if (el < 0 || el > 90) continue
    const cn0 = typeof s.cn0DbHz === 'number' && Number.isFinite(s.cn0DbHz) && s.cn0DbHz >= 0 ? s.cn0DbHz : null
    satellites.push({
      svid,
      constellation: normalizeConstellation(s.constellation),
      azimuthDeg: ((az % 360) + 360) % 360,
      elevationDeg: el,
      cn0DbHz: cn0,
      usedInFix: Boolean(s.usedInFix),
      hasEphemeris: typeof s.hasEphemeris === 'boolean' ? s.hasEphemeris : undefined,
      hasAlmanac: typeof s.hasAlmanac === 'boolean' ? s.hasAlmanac : undefined,
      carrierFreqHz:
        typeof s.carrierFreqHz === 'number' && Number.isFinite(s.carrierFreqHz) ? s.carrierFreqHz : null,
    })
  }

  const tsCandidate =
    typeof nativeMeta.measurementTimestampMs === 'number'
      ? nativeMeta.measurementTimestampMs
      : typeof obj.exportedAt === 'string' && Number.isFinite(Date.parse(obj.exportedAt))
        ? Date.parse(obj.exportedAt)
        : null

  const deviceName =
    typeof packet?.device_id === 'string'
      ? packet.device_id
      : typeof nativeMeta.deviceModel === 'string'
        ? nativeMeta.deviceModel
        : 'Android GNSS Companion'

  const supportedRaw = Array.isArray(nativeMeta.supportedConstellations)
    ? nativeMeta.supportedConstellations.map(normalizeConstellation)
    : Array.from(new Set(satellites.map((s) => s.constellation)))

  const ttff =
    typeof nativeMeta.ttffMs === 'number' && Number.isFinite(nativeMeta.ttffMs) && nativeMeta.ttffMs >= 0
      ? Math.round(nativeMeta.ttffMs)
      : null

  const rawMeasCount =
    typeof nativeMeta.rawMeasurementCount === 'number' && Number.isFinite(nativeMeta.rawMeasurementCount)
      ? Math.trunc(nativeMeta.rawMeasurementCount)
      : null

  return {
    source: obj.simulatedTest === true ? 'simulated_test' : 'android_companion_imported',
    deviceName,
    measurementTimestampMs: tsCandidate,
    ttffMs: ttff,
    supportedConstellations: supportedRaw,
    satellites,
    rawMeasurementCount: rawMeasCount,
    notes:
      satellites.length > 0
        ? `Imported native GNSS snapshot (${satellites.length} observed satellites, ${satellites.filter((s) => s.usedInFix).length} used in fix).`
        : 'Diagnostic file contains zero raw satellite entries (emulator or indoor fix without satellite ephemerides).',
  }
}
