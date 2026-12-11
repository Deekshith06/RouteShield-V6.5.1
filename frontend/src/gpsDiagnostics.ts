/**
 * Real Browser Geolocation, Fix Validation, Battery-Aware Watch Controller & GPX/JSON Diagnostics.
 *
 * Scientific & Engineering Contract:
 * - Browser `navigator.geolocation` can originate from GNSS, Wi-Fi, cell triangulation, or OS caches.
 *   This module NEVER labels browser fixes as raw satellite GNSS measurements; it uses
 *   `location_source = "browser_geolocation"` (and keeps genuine hardware GNSS reserved for native
 *   Android `GnssMeasurementsEvent` via the companion bridge).
 */

export type LocationSource =
  | "browser_geolocation"
  | "android_native_gnss"
  | "manual"
  | "last_known"
  | "dead_reckoning"
  | "map_matched"
  | "simulated_test";

export type FixQuality = "good" | "degraded" | "poor" | "stale" | "invalid";

export interface ValidatedFix {
  lon: number;
  lat: number;
  accuracyM: number;
  altitudeM: number | null;
  headingDeg: number | null;
  speedMps: number | null;
  timestampMs: number;
  source: LocationSource;
  quality: FixQuality;
  warnings: string[];
}

export interface DiagnosticState {
  permission: "prompt" | "granted" | "denied" | "unsupported";
  watching: boolean;
  paused: boolean;
  latestFix: ValidatedFix | null;
  rejectedCount: number;
  rawObservationCount: number;
  lastError: string | null;
  batterySaver: boolean;
  trackLength: number;
  distanceTravelledM: number;
  elapsedMs: number;
  staleMs: number;
}

const EARTH_RADIUS_M = 6_371_000;
export const MAX_PLAUSIBLE_SPEED_MPS = 95; // ~342 km/h ceiling above any NER ground vehicle
export const STALE_FIX_THRESHOLD_MS = 20_000;
export const STATIONARY_JITTER_THRESHOLD_M = 3.5;

export function haversineMeters(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function classifyFixQuality(
  accuracyM: number,
  ageMs: number,
  staleThresholdMs = STALE_FIX_THRESHOLD_MS,
): { quality: FixQuality; warnings: string[] } {
  const warnings: string[] = [];
  if (ageMs > staleThresholdMs) {
    warnings.push(`Stale position fix (${Math.round(ageMs / 1000)}s old)`);
    return { quality: "stale", warnings };
  }
  if (accuracyM > 150) {
    warnings.push(`Low horizontal accuracy (+/-${Math.round(accuracyM)} m); prefer map-matching or manual pin`);
    return { quality: "poor", warnings };
  }
  if (accuracyM > 45) {
    warnings.push(`Moderate horizontal accuracy (+/-${Math.round(accuracyM)} m)`);
    return { quality: "degraded", warnings };
  }
  return { quality: "good", warnings };
}

export function validatePositionFix(
  raw: {
    lon: number;
    lat: number;
    accuracyM: number;
    altitudeM?: number | null;
    headingDeg?: number | null;
    speedMps?: number | null;
    timestampMs: number;
    source?: LocationSource;
  },
  previousFix: ValidatedFix | null = null,
  nowMs: number = Date.now(),
): { fix: ValidatedFix | null; rejectionReason: string | null } {
  const { lon, lat, accuracyM, timestampMs } = raw;
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    return { fix: null, rejectionReason: "Non-finite coordinates rejected" };
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return { fix: null, rejectionReason: "Coordinates outside WGS84 bounds" };
  }
  if (Math.abs(lon) < 1e-6 && Math.abs(lat) < 1e-6) {
    return { fix: null, rejectionReason: "Null-Island (0, 0) coordinate rejected" };
  }
  if (!Number.isFinite(accuracyM) || accuracyM <= 0 || accuracyM > 25_000) {
    return { fix: null, rejectionReason: `Unusable fix accuracy: ${accuracyM}` };
  }
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return { fix: null, rejectionReason: "Invalid fix timestamp" };
  }

  const speedMps =
    raw.speedMps !== undefined && raw.speedMps !== null && Number.isFinite(raw.speedMps) && raw.speedMps >= 0 && raw.speedMps <= MAX_PLAUSIBLE_SPEED_MPS
      ? raw.speedMps
      : null;
  const headingDeg =
    raw.headingDeg !== undefined && raw.headingDeg !== null && Number.isFinite(raw.headingDeg)
      ? ((raw.headingDeg % 360) + 360) % 360
      : null;
  const altitudeM =
    raw.altitudeM !== undefined && raw.altitudeM !== null && Number.isFinite(raw.altitudeM)
      ? raw.altitudeM
      : null;

  if (timestampMs > nowMs + 5000) return { fix: null, rejectionReason: "Future fix timestamp rejected" };
  if (previousFix && timestampMs < previousFix.timestampMs) return { fix: null, rejectionReason: "Out-of-order fix timestamp rejected" };

  if (previousFix) {
    const dtSec = (timestampMs - previousFix.timestampMs) / 1000;
    if (dtSec > 0 && dtSec < 60) {
      const distM = haversineMeters(previousFix.lon, previousFix.lat, lon, lat);
      const impliedSpeed = distM / dtSec;
      if (impliedSpeed > MAX_PLAUSIBLE_SPEED_MPS && accuracyM > previousFix.accuracyM * 0.5) {
        return {
          fix: null,
          rejectionReason: `Implausible position jump (${Math.round(distM)}m in ${dtSec.toFixed(1)}s)`,
        };
      }
    }
  }

  const ageMs = Math.max(0, nowMs - timestampMs);
  const { quality, warnings } = classifyFixQuality(accuracyM, ageMs);
  const fix: ValidatedFix = {
    lon,
    lat,
    accuracyM,
    altitudeM,
    headingDeg,
    speedMps,
    timestampMs,
    source: raw.source ?? "browser_geolocation",
    quality,
    warnings,
  };
  return { fix, rejectionReason: null };
}

const XML_ESCAPE: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

export function exportTrackAsGpx(track: readonly ValidatedFix[], trackName = "RouteShield-NER Track"): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => XML_ESCAPE[ch] ?? ch);
  const points = track
    .map((pt) => {
      const ele = pt.altitudeM !== null ? `<ele>${pt.altitudeM.toFixed(1)}</ele>` : "";
      const time = `<time>${new Date(pt.timestampMs).toISOString()}</time>`;
      const desc = `<desc>${esc(`source=${pt.source};accuracy_m=${pt.accuracyM.toFixed(1)};quality=${pt.quality}`)}</desc>`;
      return `      <trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lon.toFixed(6)}">${ele}${time}${desc}</trkpt>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="RouteShield-NER PWA" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${esc(trackName)}</name>
    <trkseg>
${points}
    </trkseg>
  </trk>
</gpx>
`;
}

export class GpsDiagnosticsController {
  private watchId: number | null = null;
  private lastAcceptedAt = 0;
  private startedAt: number | null = null;
  private track: ValidatedFix[] = [];
  private rawObservations: ValidatedFix[] = [];
  private state: DiagnosticState;
  private readonly listeners = new Set<(state: DiagnosticState) => void>();
  private readonly maxTrackPoints: number;

  constructor(maxTrackPoints = 2000) {
    this.maxTrackPoints = maxTrackPoints;
    this.state = {
      permission: typeof navigator !== "undefined" && "geolocation" in navigator ? "prompt" : "unsupported",
      watching: false,
      paused: false,
      latestFix: null,
      rejectedCount: 0,
      rawObservationCount: 0,
      lastError: null,
      batterySaver: false,
      trackLength: 0,
      distanceTravelledM: 0,
      elapsedMs: 0,
      staleMs: 0,
    };
  }

  subscribe(fn: (state: DiagnosticState) => void): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const fn of this.listeners) {
      fn(snap);
    }
  }

  snapshot(nowMs = Date.now()): DiagnosticState {
    const latest = this.state.latestFix;
    const staleMs = latest ? Math.max(0, nowMs - latest.timestampMs) : 0;
    let adjusted = latest;
    if (latest && staleMs > STALE_FIX_THRESHOLD_MS && latest.quality !== "stale") {
      adjusted = {
        ...latest,
        quality: "stale",
        warnings: [`Stale position fix (${Math.round(staleMs / 1000)}s old)`],
      };
    }
    const elapsedMs = this.startedAt !== null && (this.state.watching || this.state.paused)
      ? Math.max(0, nowMs - this.startedAt)
      : this.state.elapsedMs;
    return {
      ...this.state,
      latestFix: adjusted,
      staleMs,
      elapsedMs,
      trackLength: this.track.length,
      rawObservationCount: this.rawObservations.length,
    };
  }

  getTrack(): readonly ValidatedFix[] {
    return this.track;
  }

  getRawObservations(): readonly ValidatedFix[] {
    return this.rawObservations;
  }

  clearTrack(): void {
    this.track = [];
    this.rawObservations = [];
    this.state.distanceTravelledM = 0;
    this.state.elapsedMs = 0;
    this.startedAt = this.state.watching ? Date.now() : null;
    this.emit();
  }

  exportDiagnosticsJson(nowMs = Date.now()): string {
    return JSON.stringify(
      {
        exportedAt: new Date(nowMs).toISOString(),
        disclaimer:
          "Browser geolocation provenance reflects OS/browser provider (not raw satellite GNSS).",
        state: this.snapshot(nowMs),
        track: this.track,
        rawObservationsCount: this.rawObservations.length,
      },
      null,
      2,
    );
  }

  setBatterySaver(enabled: boolean): void {
    if (this.state.batterySaver === enabled) {
      return;
    }
    this.state.batterySaver = enabled;
    if (this.state.watching) {
      this.stopWatchHandle();
      this.startWatchHandle();
    } else {
      this.emit();
    }
  }

  ingestRawPosition(
    raw: {
      lon: number;
      lat: number;
      accuracyM: number;
      altitudeM?: number | null;
      headingDeg?: number | null;
      speedMps?: number | null;
      timestampMs: number;
      source?: LocationSource;
    },
    nowMs = Date.now(),
  ): ValidatedFix | null {
    if (this.state.paused) {
      return this.state.latestFix;
    }
    const minIntervalMs = this.state.batterySaver ? 5000 : 1000;
    if (this.lastAcceptedAt > 0 && nowMs - this.lastAcceptedAt < minIntervalMs && raw.source === "browser_geolocation") {
      return this.state.latestFix;
    }
    const { fix, rejectionReason } = validatePositionFix(raw, this.state.latestFix, nowMs);
    if (!fix) {
      this.state.rejectedCount += 1;
      this.state.lastError = rejectionReason;
      this.emit();
      return null;
    }

    this.rawObservations.push(fix);
    if (this.rawObservations.length > this.maxTrackPoints * 2) {
      this.rawObservations.shift();
    }

    this.lastAcceptedAt = nowMs;
    const prevFiltered = this.track.length > 0 ? this.track[this.track.length - 1] : null;
    this.state.latestFix = fix;
    this.state.lastError = null;
    if (fix.source === "browser_geolocation") {
      this.state.permission = "granted";
    }

    // Suppress stationary GPS jitter (<3.5m move at speed < 0.8 m/s) in filtered route distance/polyline
    if (prevFiltered) {
      const stepM = haversineMeters(prevFiltered.lon, prevFiltered.lat, fix.lon, fix.lat);
      const stationary =
        stepM < STATIONARY_JITTER_THRESHOLD_M && (fix.speedMps === null || fix.speedMps < 0.8);
      if (!stationary) {
        this.state.distanceTravelledM += stepM;
        this.track.push(fix);
      }
    } else {
      this.track.push(fix);
    }
    if (this.track.length > this.maxTrackPoints) {
      this.track.shift();
    }
    this.emit();
    return fix;
  }

  private startWatchHandle(): void {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      this.state.permission = "unsupported";
      this.state.lastError = "Geolocation API unavailable in this browser";
      this.emit();
      return;
    }
    if (this.watchId !== null) return;
    const options: PositionOptions = this.state.batterySaver
      ? { enableHighAccuracy: false, maximumAge: 10_000, timeout: 15_000 }
      : { enableHighAccuracy: true, maximumAge: 2_000, timeout: 10_000 };

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.ingestRawPosition({
          lon: pos.coords.longitude,
          lat: pos.coords.latitude,
          accuracyM: pos.coords.accuracy,
          altitudeM: pos.coords.altitude,
          headingDeg: pos.coords.heading,
          speedMps: pos.coords.speed,
          timestampMs: pos.timestamp || Date.now(),
          source: "browser_geolocation",
        });
      },
      (err) => {
        if (err.code === 1) {
          this.state.permission = "denied";
          this.stop();
          return;
        }
        this.state.lastError = err.message || `Geolocation error (${err.code})`;
        this.emit();
      },
      options,
    );
  }

  private stopWatchHandle(): void {
    if (this.watchId !== null && typeof navigator !== "undefined" && "geolocation" in navigator) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }

  start(): void {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      this.state.permission = "unsupported";
      this.state.lastError = "Geolocation API unavailable in this browser";
      this.emit();
      return;
    }
    if (this.startedAt === null) {
      this.startedAt = Date.now();
    }
    this.state.watching = true;
    this.state.paused = false;
    this.startWatchHandle();
    this.emit();
  }

  pause(): void {
    if (!this.state.watching) return;
    this.state.paused = true;
    this.state.watching = false;
    if (this.startedAt !== null) {
      this.state.elapsedMs = Math.max(this.state.elapsedMs, Date.now() - this.startedAt);
    }
    this.stopWatchHandle();
    this.emit();
  }

  resume(): void {
    if (!this.state.paused) {
      this.start();
      return;
    }
    this.state.paused = false;
    this.state.watching = true;
    this.startWatchHandle();
    this.emit();
  }

  stop(): void {
    this.stopWatchHandle();
    if (this.startedAt !== null) {
      this.state.elapsedMs = Math.max(this.state.elapsedMs, Date.now() - this.startedAt);
      this.startedAt = null;
    }
    this.state.watching = false;
    this.state.paused = false;
    this.emit();
  }
}
