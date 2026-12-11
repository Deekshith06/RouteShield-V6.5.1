import { hubNames, hubs, type DistrictScore, type Hub, type Position } from './api'

export interface PlaceSearchResult {
  id: string
  name: string
  category: 'hub' | 'district' | 'road' | 'coordinates'
  subtitle: string
  lon: number
  lat: number
  hub?: Hub
  regionHint?: string
}

const HUB_STATE_HINT: Record<Hub, { state: string; region: string }> = {
  Guwahati: { state: 'Assam', region: 'assam' },
  Shillong: { state: 'Meghalaya', region: 'meghalaya' },
  Silchar: { state: 'Assam (Barak Valley)', region: 'assam' },
  Dimapur: { state: 'Nagaland', region: 'nagaland' },
  Kohima: { state: 'Nagaland', region: 'nagaland' },
  Imphal: { state: 'Manipur', region: 'manipur' },
  Aizawl: { state: 'Mizoram', region: 'mizoram' },
  Agartala: { state: 'Tripura', region: 'tripura' },
  Gangtok: { state: 'Sikkim', region: 'sikkim' },
  Itanagar: { state: 'Arunachal Pradesh', region: 'arunachal-pradesh' },
  Dibrugarh: { state: 'Assam (Upper Assam)', region: 'assam' },
}

const HUB_COORDINATES: Record<Hub, Position> = Object.fromEntries(
  hubNames.map((h) => [h, { lon: hubs[h][0], lat: hubs[h][1] }]),
) as Record<Hub, Position>

const SEARCH_INDEX_KEY = 'routeshield_offline_places_v1'

export interface CachedPlaceRecord {
  id: string
  name: string
  subtitle: string
  lon: number
  lat: number
}

export function saveOfflinePlaceIndex(entries: CachedPlaceRecord[]): void {
  try {
    localStorage.setItem(
      SEARCH_INDEX_KEY,
      JSON.stringify({ savedAt: new Date().toISOString(), entries }),
    )
  } catch {
    // Storage quota full or restricted
  }
}

export function loadOfflinePlaceIndex(): CachedPlaceRecord[] {
  try {
    const raw = localStorage.getItem(SEARCH_INDEX_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as { entries?: CachedPlaceRecord[] }
    return Array.isArray(parsed.entries) ? parsed.entries : []
  } catch {
    return []
  }
}

export function getOfflinePlaceIndexCount(): number {
  return hubNames.length + loadOfflinePlaceIndex().length
}

export function parseCoordinateQuery(query: string): Position | null {
  const m = query.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2])
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  // Support lat,lon (typical NER 21.9..29.5, 88..97.5) or lon,lat
  if (a >= 20 && a <= 31 && b >= 87 && b <= 98) {
    return { lat: a, lon: b }
  }
  if (b >= 20 && b <= 31 && a >= 87 && a <= 98) {
    return { lon: a, lat: b }
  }
  if (a >= -90 && a <= 90 && b >= -180 && b <= 180) {
    return { lat: a, lon: b }
  }
  return null
}

export function searchPlaces(
  query: string,
  districts: readonly DistrictScore[] = [],
  extraPlaces: readonly CachedPlaceRecord[] = loadOfflinePlaceIndex(),
): PlaceSearchResult[] {
  const q = query.trim().toLowerCase()
  const results: PlaceSearchResult[] = []

  const coord = parseCoordinateQuery(query)
  if (coord) {
    results.push({
      id: `coord:${coord.lat.toFixed(5)},${coord.lon.toFixed(5)}`,
      name: `${coord.lat.toFixed(4)}, ${coord.lon.toFixed(4)}`,
      category: 'coordinates',
      subtitle: 'Map coordinates',
      lon: coord.lon,
      lat: coord.lat,
    })
  }

  for (const hub of hubNames) {
    const info = HUB_STATE_HINT[hub]
    if (!q || hub.toLowerCase().includes(q) || info.state.toLowerCase().includes(q)) {
      results.push({
        id: `hub:${hub}`,
        name: hub,
        category: 'hub',
        subtitle: `${info.state} · Regional hub`,
        lon: HUB_COORDINATES[hub].lon,
        lat: HUB_COORDINATES[hub].lat,
        hub,
        regionHint: info.region,
      })
    }
  }

  const seen = new Set(results.map((r) => r.name.toLowerCase()))
  for (const p of extraPlaces) {
    if (seen.has(p.name.toLowerCase())) continue
    if (!q || p.name.toLowerCase().includes(q) || p.subtitle.toLowerCase().includes(q)) {
      seen.add(p.name.toLowerCase())
      results.push({
        id: p.id,
        name: p.name,
        category: 'road',
        subtitle: p.subtitle,
        lon: p.lon,
        lat: p.lat,
      })
    }
  }

  // Surface matching district names (with nearest hub approximate anchor when offline)
  if (q.length >= 2) {
    for (const d of districts) {
      if (seen.has(d.district.toLowerCase())) continue
      if (d.district.toLowerCase().includes(q)) {
        seen.add(d.district.toLowerCase())
        results.push({
          id: `dist:${d.district_id}`,
          name: d.district,
          category: 'district',
          subtitle: `District · ${d.percent}% connected (${d.mapped_km} km)`,
          lon: 92.56,
          lat: 25.55,
        })
      }
      if (results.length >= 16) break
    }
  }

  return results.slice(0, 12)
}

export function nearestHubForPosition(pos: Position): Hub {
  let best: Hub = 'Guwahati'
  let bestDist = Infinity
  for (const h of hubNames) {
    const [hlon, hlat] = hubs[h]
    const d = (hlon - pos.lon) ** 2 + (hlat - pos.lat) ** 2
    if (d < bestDist) {
      bestDist = d
      best = h
    }
  }
  return best
}
