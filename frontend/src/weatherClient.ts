/**
 * RouteShield V6 Live Checkpoint Weather Client (Open-Meteo CC BY 4.0) with
 * persistent offline cache and strict freshness / ETA hour-index tracking.
 */

export interface CorridorWeatherCheckpointOut {
  label: string;
  lon: number;
  lat: number;
  eta_offset_sec: number;
  forecast_for_iso: string;
  issued_at_iso: string | null;
  freshness: "live" | "cached" | "unavailable";
  source: string;
  temperature_c: number | null;
  precipitation_mm: number | null;
  precipitation_probability_pct: number | null;
  wind_speed_kmh: number | null;
  visibility_m: number | null;
  weather_code: number | null;
  condition_label: string;
  advisory_level: "clear" | "caution" | "severe" | "unknown";
  advisory_note: string;
}

export interface CorridorWeatherResponse {
  provider: string;
  imd_gateway_configured: boolean;
  imd_note: string;
  generated_at_iso: string;
  freshness: "live" | "cached" | "live_and_cached" | "unavailable";
  checkpoints: CorridorWeatherCheckpointOut[];
  cachedAgeMin?: number;
}

export interface JunctionControlRecord {
  id: string;
  osm_type: "node" | "way";
  osm_id: number;
  control_type: "traffic_signals" | "stop" | "give_way" | "roundabout" | "highway_exit" | "marked_crossing";
  lon: number;
  lat: number;
  name: string | null;
  ref: string | null;
  direction: string | null;
  lanes: string | null;
  turn_lanes: string | null;
  destination: string | null;
  source: string;
  license: string;
}

export interface CorridorImageryRecord {
  label: string;
  corridor: string;
  lon: number;
  lat: number;
  imagery: {
    source: string;
    license: string;
    attribution: string;
    capture_date: string;
    heading_deg: number | null;
    distance_m: number;
    local_file: string;
    sha256: string;
    direction_matched: boolean;
  } | null;
  fallback: string;
}

const WEATHER_CACHE_KEY = "routeshield_corridor_weather_v6";
const JUNCTIONS_CACHE_KEY = "routeshield_offline_junctions_v6";
const IMAGERY_CACHE_KEY = "routeshield_offline_imagery_v6";

export type WeatherRequestPoint = { label: string; lon: number; lat: number; eta_offset_sec: number };

function sameWeatherCheckpoints(a: readonly WeatherRequestPoint[], b: readonly WeatherRequestPoint[]): boolean {
  return a.length === b.length && a.every((p, i) =>
    p.label === b[i].label && Math.abs(p.lon - b[i].lon) < 0.00001 && Math.abs(p.lat - b[i].lat) < 0.00001 &&
    Math.abs(p.eta_offset_sec - b[i].eta_offset_sec) <= 300);
}

function utcTime(value: string | null | undefined): number {
  if (typeof value !== "string" || !value) return NaN;
  return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`);
}

const WMO_CODES = new Set([0,1,2,3,45,48,51,53,55,56,57,61,63,65,66,67,71,73,75,77,80,81,82,85,86,95,96,99]);
const finiteBetween = (x: unknown, min: number, max: number): x is number => typeof x === "number" && Number.isFinite(x) && x >= min && x <= max;
const nullableNumber = (x: unknown, min: number, max: number) => x === null || finiteBetween(x,min,max);
const nonempty = (x: unknown): x is string => typeof x === "string" && x.trim().length > 0;
function validWeather(data: CorridorWeatherResponse, expected: readonly WeatherRequestPoint[] | undefined, now = Date.now()): boolean {
  if (!data || !Array.isArray(data.checkpoints) || !data.checkpoints.length || data.checkpoints.length > 8 || !nonempty(data.provider) || typeof data.imd_gateway_configured !== "boolean" || typeof data.imd_note !== "string") return false;
  const age = now - utcTime(data.generated_at_iso);
  if (!Number.isFinite(age) || age < -60_000 || age > 6 * 3600_000) return false;
  if (!data.checkpoints.every(c => validPoint(c) && nonempty(c.label) && finiteBetween(c.eta_offset_sec,0,72*3600) && nonempty(c.source) && nonempty(c.condition_label) && nonempty(c.advisory_note) && ["clear","caution","severe","unknown"].includes(c.advisory_level) && nullableNumber(c.temperature_c,-100,100) && nullableNumber(c.precipitation_mm,0,10000) && nullableNumber(c.precipitation_probability_pct,0,100) && nullableNumber(c.wind_speed_kmh,0,1000) && nullableNumber(c.visibility_m,0,1000000) && (c.weather_code === null || WMO_CODES.has(c.weather_code)))) return false;
  if (expected && !sameWeatherCheckpoints(expected, data.checkpoints)) return false;
  const hasLive = data.checkpoints.some(c=>c.freshness === "live"), hasCached = data.checkpoints.some(c=>c.freshness === "cached");
  const aggregate = hasLive ? hasCached ? "live_and_cached" : "live" : hasCached ? "cached" : "unavailable";
  if (data.freshness !== aggregate) return false;
  return data.checkpoints.every((c, i) => {
    const targetHour = Math.floor((now + (expected?.[i]?.eta_offset_sec ?? c.eta_offset_sec) * 1000) / 3600_000);
    if (Math.floor(utcTime(c.forecast_for_iso) / 3600_000) !== targetHour) return false;
    if (c.freshness === "unavailable") return c.issued_at_iso === null && c.advisory_level === "unknown" && [c.temperature_c,c.precipitation_mm,c.precipitation_probability_pct,c.wind_speed_kmh,c.visibility_m,c.weather_code].every(v=>v===null);
    if (c.freshness !== "live" && c.freshness !== "cached") return false;
    if ([c.temperature_c,c.precipitation_mm,c.precipitation_probability_pct,c.wind_speed_kmh,c.visibility_m,c.weather_code].every(v=>v===null)) return false;
    const issuedAge = now - utcTime(c.issued_at_iso);
    return Number.isFinite(issuedAge) && issuedAge >= -60_000 && issuedAge <= 6 * 3600_000;
  });
}

export function readCachedCorridorWeather(expected?: readonly WeatherRequestPoint[]): CorridorWeatherResponse | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CorridorWeatherResponse;
    if (!validWeather(parsed, expected)) return null;
    const ageMs = Math.max(Date.now() - utcTime(parsed.generated_at_iso), ...parsed.checkpoints.filter(c => c.freshness !== "unavailable").map(c => Date.now() - utcTime(c.issued_at_iso)));
    const ageMin = Number.isFinite(ageMs) ? Math.max(0, Math.round(ageMs / 60000)) : undefined;
    if (!Number.isFinite(ageMs) || ageMs < -60_000 || ageMs > 6 * 3600 * 1000) return null;
    return {
      ...parsed,
      freshness: parsed.freshness === "unavailable" ? "unavailable" : "cached",
      cachedAgeMin: parsed.freshness === "unavailable" ? undefined : ageMin,
      checkpoints: parsed.checkpoints.map((c) => ({ ...c, freshness: c.freshness === "unavailable" ? "unavailable" : "cached" })),
    };
  } catch {
    return null;
  }
}

export async function fetchCorridorWeather(
  checkpoints: Array<{ label: string; lon: number; lat: number; eta_offset_sec: number }>,
  opts: { online: boolean; forceRefresh?: boolean; signal?: AbortSignal },
): Promise<CorridorWeatherResponse | null> {
  if (checkpoints.length === 0 || opts.signal?.aborted) return null;
  const requested = checkpoints.slice(0, 8);
  if (!opts.online || typeof fetch !== "function") {
    return readCachedCorridorWeather(requested);
  }
  try {
    const res = await fetch("/api/v1/weather/corridor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ checkpoints: requested, force_refresh: Boolean(opts.forceRefresh) }),
      signal: opts.signal,
    });
    if (opts.signal?.aborted) return null;
    if (!res.ok) return readCachedCorridorWeather(requested);
    const data = (await res.json()) as CorridorWeatherResponse;
    if (opts.signal?.aborted) return null;
    if (validWeather(data, requested) && data.freshness !== "unavailable") {
      try {
        localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(data));
      } catch {
        // Ignore quota error
      }
      const ages = data.checkpoints.filter(c => c.freshness === "cached").map(c => Math.max(0,Date.now()-utcTime(c.issued_at_iso)));
      return ages.length ? {...data,cachedAgeMin:Math.round(Math.max(...ages)/60000)} : data;
    }
    return readCachedCorridorWeather(requested) ?? (data && data.freshness === "unavailable" && validWeather(data, requested) ? data : null);
  } catch {
    return opts.signal?.aborted ? null : readCachedCorridorWeather(requested);
  }
}

type MetadataEnvelope<T> = {version: string; revision: string; records: T[]};
function validPoint(p: {lon?: unknown; lat?: unknown} | null): boolean {
  return !!p && finiteBetween(p.lon,-180,180) && finiteBetween(p.lat,-90,90);
}
function validJunction(j: JunctionControlRecord): boolean {
  return validPoint(j) && nonempty(j.id) && ["node","way"].includes(j.osm_type) && Number.isSafeInteger(j.osm_id) && j.osm_id > 0 && ["traffic_signals","stop","give_way","roundabout","highway_exit","marked_crossing"].includes(j.control_type) && nonempty(j.source) && nonempty(j.license) && [j.name,j.ref,j.direction,j.lanes,j.turn_lanes,j.destination].every(x=>x===null||typeof x==="string");
}
function validImagery(i: CorridorImageryRecord): boolean {
  if (!validPoint(i) || !nonempty(i.label) || !nonempty(i.corridor) || !nonempty(i.fallback)) return false;
  const m=i.imagery;
  return m===null || (!!m && m.direction_matched===true && nonempty(m.source) && nonempty(m.license) && nonempty(m.attribution) && nonempty(m.capture_date) && Number.isFinite(utcTime(m.capture_date)) && nullableNumber(m.heading_deg,0,360) && finiteBetween(m.distance_m,0,100000) && nonempty(m.local_file) && !m.local_file.includes("..") && /^[a-f0-9]{64}$/i.test(m.sha256));
}
function readMetadata<T>(key: string, validate: (x:T)=>boolean): MetadataEnvelope<T> | null {
  try {
    const raw=localStorage.getItem(key);
    if (!raw) return null;
    const data=JSON.parse(raw) as MetadataEnvelope<T>;
    const stamp=utcTime(data?.revision);
    return data?.version === "6.0" && Number.isFinite(stamp) && stamp <= Date.now()+60_000 && Array.isArray(data.records) && data.records.every(validate) ? data : null;
  } catch { return null; }
}
export function junctionCacheStatus(): "missing" | "corrupt" | "ready" {
  try { return !localStorage.getItem(JUNCTIONS_CACHE_KEY) ? "missing" : readMetadata(JUNCTIONS_CACHE_KEY,validJunction) ? "ready" : "corrupt"; } catch { return "corrupt"; }
}
export function loadCachedJunctions(): JunctionControlRecord[] { return readMetadata(JUNCTIONS_CACHE_KEY,validJunction)?.records ?? []; }
async function fetchMetadata<T>(url: string, key: string, recordsKey: string, timeKey: string, validate: (x: T) => boolean, signal?: AbortSignal): Promise<T[] | null> {
  try {
    const response = await fetch(url, {signal, cache:"no-store"});
    if (!response.ok || signal?.aborted) return null;
    const expectedHash = response.headers.get("X-Resource-SHA256") ?? "";
    if (!/^[a-f0-9]{64}$/i.test(expectedHash) || !globalThis.crypto?.subtle) return null;
    const bytes = await response.arrayBuffer();
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(x=>x.toString(16).padStart(2,"0")).join("");
    if (hash.toLowerCase() !== expectedHash.toLowerCase() || signal?.aborted) return null;
    const data = JSON.parse(new TextDecoder().decode(bytes));
    const records = data?.[recordsKey];
    const revision = data?.[timeKey];
    const stamp = utcTime(revision);
    if (data?.version !== "6.0" || !Number.isFinite(stamp) || stamp > Date.now()+60_000 || !Array.isArray(records) || !records.every(validate)) return null;
    // Read the most recent committed revision after the fetch, not before it.
    let prior: MetadataEnvelope<T> | null = null;
    prior = readMetadata(key, validate);
    if (prior?.revision && stamp < utcTime(prior.revision)) return null;
    if (signal?.aborted) return null;
    localStorage.setItem(key,JSON.stringify({version:data.version, revision, records, [recordsKey]:records}));
    return records;
  } catch { return null; }
}
export async function syncOfflineJunctionsAndImagery(signal?: AbortSignal): Promise<{
  junctions: JunctionControlRecord[];
  imagery: CorridorImageryRecord[];
}> {
  if (typeof fetch !== "function" || signal?.aborted) return {junctions:loadCachedJunctions(), imagery:loadCachedImagery()};
  const junctions = await fetchMetadata<JunctionControlRecord>("/api/v1/offline-junctions", JUNCTIONS_CACHE_KEY, "junctions", "generated_at", validJunction,signal);
  const imagery = await fetchMetadata<CorridorImageryRecord>("/api/v1/offline-imagery", IMAGERY_CACHE_KEY, "locations", "audited_at", validImagery,signal);
  return {junctions:junctions ?? loadCachedJunctions(), imagery:imagery ?? loadCachedImagery()};
}

export function loadCachedImagery(): CorridorImageryRecord[] { return readMetadata(IMAGERY_CACHE_KEY,validImagery)?.records ?? []; }
