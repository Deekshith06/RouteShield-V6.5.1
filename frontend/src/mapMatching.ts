/**
 * Phase 7 HMM / Viterbi Road Map-Matching & Bounded Road-Constrained Dead Reckoning.
 *
 * Scientific & Safety Contract:
 * - Resolves parallel roads and junctions using perpendicular distance + heading emission +
 *   topological adjacency continuity between consecutive epochs.
 * - Dead reckoning ONLY activates during temporary GPS loss after an established matched motion state,
 *   grows horizontal uncertainty linearly with elapsed time & distance, clamps drift strictly onto
 *   connected road topology, and transitions to `degraded_unlocalized` beyond 60s or 200m uncertainty.
 */

import { LocationSource } from "./gpsDiagnostics";
import { geodesicDistanceM, OfflineEdge, OfflineGraphIndex } from "./offlineRouter";
import { computeBearingDeg, pointToSegmentDistanceM } from "./turnByTurn";

export type LocalizationMode =
  | "matched_gps"
  | "raw_gps"
  | "dead_reckoning"
  | "degraded_unlocalized";

export interface MatchedState {
  lon: number;
  lat: number;
  edgeId: number | null;
  roadBearingDeg: number | null;
  confidence: number; // [0, 1]
  uncertaintyM: number;
  source: LocationSource;
  mode: LocalizationMode;
  drElapsedSec: number;
  warning: string | null;
}

export interface RawObservation {
  lon: number;
  lat: number;
  accuracyM: number;
  headingDeg?: number | null;
  speedMps?: number | null;
  timestampMs: number;
}

const MAX_CANDIDATE_DIST_M = 120;
const SIGMA_GPS_M = 20;
export const MAX_DR_SECONDS = 60;
export const MAX_DR_UNCERTAINTY_M = 200;

interface CandidateProjection {
  edge: OfflineEdge;
  projected: [number, number];
  distanceM: number;
  bearingDeg: number;
  emissionCost: number;
}

function findCandidates(
  index: OfflineGraphIndex,
  obs: RawObservation,
): CandidateProjection[] {
  const candidates: CandidateProjection[] = [];
  const degRadius = 0.0025; // ~275m bounding filter before exact geodesic distance

  for (const edge of index.edgesById.values()) {
    const [uLon, uLat] = edge.coords[0];
    const [vLon, vLat] = edge.coords[edge.coords.length - 1];
    const minLon = Math.min(uLon, vLon) - degRadius;
    const maxLon = Math.max(uLon, vLon) + degRadius;
    const minLat = Math.min(uLat, vLat) - degRadius;
    const maxLat = Math.max(uLat, vLat) + degRadius;
    if (obs.lon < minLon || obs.lon > maxLon || obs.lat < minLat || obs.lat > maxLat) {
      continue;
    }

    let bestDist = Infinity;
    let bestProj: [number, number] = edge.coords[0];
    let bestBearing = 0;

    for (let i = 0; i < edge.coords.length - 1; i++) {
      const a = edge.coords[i];
      const b = edge.coords[i + 1];
      const seg = pointToSegmentDistanceM([obs.lon, obs.lat], a, b);
      if (seg.distanceM < bestDist) {
        bestDist = seg.distanceM;
        bestProj = seg.projected;
        bestBearing = computeBearingDeg(a, b);
      }
    }

    if (bestDist <= MAX_CANDIDATE_DIST_M) {
      const sigma = Math.max(SIGMA_GPS_M, Math.min(60, obs.accuracyM));
      let emissionCost = (bestDist / sigma) ** 2;
      if (
        obs.headingDeg !== undefined &&
        obs.headingDeg !== null &&
        (obs.speedMps ?? 0) >= 1.5
      ) {
        const diff = Math.abs(((obs.headingDeg - bestBearing + 540) % 360) - 180);
        // Penalize opposite-direction / orthogonal parallel roads
        emissionCost += (diff / 45) ** 2;
      }
      candidates.push({
        edge,
        projected: bestProj,
        distanceM: bestDist,
        bearingDeg: bestBearing,
        emissionCost,
      });
    }
  }

  candidates.sort((a, b) => a.emissionCost - b.emissionCost);
  return candidates.slice(0, 6);
}

export class RoadMapMatcher {
  private lastEdge: OfflineEdge | null = null;
  private lastMatchedPos: [number, number] | null = null;
  private lastBearingDeg: number | null = null;
  private lastSpeedMps = 0;
  private lastFixTimeMs: number | null = null;
  private lastAccuracyM = 15;
  private drStartMs: number | null = null;

  reset(): void {
    this.lastEdge = null;
    this.lastMatchedPos = null;
    this.lastBearingDeg = null;
    this.lastSpeedMps = 0;
    this.lastFixTimeMs = null;
    this.lastAccuracyM = 15;
    this.drStartMs = null;
  }

  matchGpsFix(index: OfflineGraphIndex, obs: RawObservation): MatchedState {
    const candidates = findCandidates(index, obs);
    this.drStartMs = null;

    if (candidates.length === 0) {
      this.lastFixTimeMs = obs.timestampMs;
      this.lastAccuracyM = obs.accuracyM;
      if (obs.speedMps !== undefined && obs.speedMps !== null) this.lastSpeedMps = obs.speedMps;
      if (obs.headingDeg !== undefined && obs.headingDeg !== null) this.lastBearingDeg = obs.headingDeg;
      return {
        lon: obs.lon,
        lat: obs.lat,
        edgeId: null,
        roadBearingDeg: obs.headingDeg ?? null,
        confidence: 0.25,
        uncertaintyM: obs.accuracyM,
        source: "browser_geolocation",
        mode: "raw_gps",
        drElapsedSec: 0,
        warning: "Outside mapped road corridor (>120 m); displaying raw position",
      };
    }

    let chosen = candidates[0];
    if (this.lastEdge && this.lastMatchedPos) {
      let bestTotal = Infinity;
      const gpsStepM = geodesicDistanceM(
        this.lastMatchedPos[0],
        this.lastMatchedPos[1],
        obs.lon,
        obs.lat,
      );
      for (const cand of candidates) {
        let transitionPenalty = 0;
        if (cand.edge.id === this.lastEdge.id) {
          transitionPenalty = 0;
        } else if (cand.edge.u === this.lastEdge.v || cand.edge.v === this.lastEdge.u) {
          transitionPenalty = 0.25;
        } else {
          // Compare graph adjacency hop vs GPS step distance
          const adj = index.adjacency.get(this.lastEdge.v) ?? [];
          const twoHop = adj.some((nxt) => nxt.id === cand.edge.id || nxt.v === cand.edge.u);
          transitionPenalty = twoHop ? 0.8 : Math.min(6.0, 2.5 + gpsStepM / 80);
        }
        const total = cand.emissionCost + transitionPenalty;
        if (total < bestTotal) {
          bestTotal = total;
          chosen = cand;
        }
      }
    }

    this.lastEdge = chosen.edge;
    this.lastMatchedPos = chosen.projected;
    this.lastBearingDeg = chosen.bearingDeg;
    if (obs.speedMps !== undefined && obs.speedMps !== null && obs.speedMps >= 0) {
      this.lastSpeedMps = obs.speedMps;
    } else if (this.lastFixTimeMs !== null) {
      const dt = (obs.timestampMs - this.lastFixTimeMs) / 1000;
      if (dt > 0.2 && dt < 30) {
        const dist = geodesicDistanceM(
          chosen.projected[0],
          chosen.projected[1],
          obs.lon,
          obs.lat,
        );
        this.lastSpeedMps = Math.min(35, Math.max(0, dist / dt));
      }
    }
    this.lastFixTimeMs = obs.timestampMs;
    this.lastAccuracyM = Math.max(5, Math.min(obs.accuracyM, chosen.distanceM + 10));

    const confidence = Math.max(0.2, Math.min(0.99, Math.exp(-chosen.emissionCost / 4)));
    return {
      lon: chosen.projected[0],
      lat: chosen.projected[1],
      edgeId: chosen.edge.id,
      roadBearingDeg: chosen.bearingDeg,
      confidence: Math.round(confidence * 100) / 100,
      uncertaintyM: Math.round(this.lastAccuracyM * 10) / 10,
      source: "map_matched",
      mode: "matched_gps",
      drElapsedSec: 0,
      warning: null,
    };
  }

  stepDeadReckoning(
    index: OfflineGraphIndex,
    nowMs: number,
    imuHeadingDeltaDeg: number | null = null,
  ): MatchedState {
    if (!this.lastEdge || !this.lastMatchedPos || this.lastFixTimeMs === null) {
      return {
        lon: 91.7458,
        lat: 26.1445,
        edgeId: null,
        roadBearingDeg: null,
        confidence: 0,
        uncertaintyM: MAX_DR_UNCERTAINTY_M,
        source: "last_known",
        mode: "degraded_unlocalized",
        drElapsedSec: 0,
        warning: "Dead reckoning unavailable without prior matched road lock.",
      };
    }

    if (this.drStartMs === null) {
      this.drStartMs = this.lastFixTimeMs;
    }
    const elapsedSec = Math.max(0, (nowMs - this.drStartMs) / 1000);
    // Uncertainty grows with both time and estimated speed drift (~2.5 m/s base + 18% of speed)
    const uncertaintyM = this.lastAccuracyM + elapsedSec * (2.5 + 0.18 * this.lastSpeedMps);

    if (elapsedSec > MAX_DR_SECONDS || uncertaintyM > MAX_DR_UNCERTAINTY_M) {
      return {
        lon: this.lastMatchedPos[0],
        lat: this.lastMatchedPos[1],
        edgeId: this.lastEdge.id,
        roadBearingDeg: this.lastBearingDeg,
        confidence: 0,
        uncertaintyM: Math.round(uncertaintyM),
        source: "last_known",
        mode: "degraded_unlocalized",
        drElapsedSec: Math.round(elapsedSec * 10) / 10,
        warning: `Dead-reckoning limit exceeded (${Math.round(elapsedSec)}s / +/-${Math.round(uncertaintyM)}m). Re-acquire GPS or set manual pin.`,
      };
    }

    // Advance along current road centerline (bounded by edge endpoint; transitions smoothly if connected)
    const travelM = Math.min(this.lastEdge.lengthM, Math.max(0, this.lastSpeedMps) * elapsedSec);
    const startPt = this.lastMatchedPos;
    const endPt = this.lastEdge.coords[this.lastEdge.coords.length - 1];
    const remOnEdge = geodesicDistanceM(startPt[0], startPt[1], endPt[0], endPt[1]);
    const frac = remOnEdge > 1 ? Math.min(1, travelM / remOnEdge) : 0;
    let estLon = startPt[0] + frac * (endPt[0] - startPt[0]);
    let estLat = startPt[1] + frac * (endPt[1] - startPt[1]);
    let activeEdge = this.lastEdge;
    let bearing = this.lastBearingDeg ?? computeBearingDeg(startPt, endPt);

    if (frac >= 0.99 && index.adjacency.has(this.lastEdge.v)) {
      const targetHeading =
        imuHeadingDeltaDeg !== null ? (bearing + imuHeadingDeltaDeg + 360) % 360 : bearing;
      const nexts = index.adjacency.get(this.lastEdge.v) ?? [];
      if (nexts.length > 0) {
        nexts.sort((a, b) => {
          const ba = computeBearingDeg(a.coords[0], a.coords[a.coords.length - 1]);
          const bb = computeBearingDeg(b.coords[0], b.coords[b.coords.length - 1]);
          const da = Math.abs(((ba - targetHeading + 540) % 360) - 180);
          const db = Math.abs(((bb - targetHeading + 540) % 360) - 180);
          return da - db;
        });
        activeEdge = nexts[0];
        estLon = activeEdge.coords[0][0];
        estLat = activeEdge.coords[0][1];
        bearing = computeBearingDeg(
          activeEdge.coords[0],
          activeEdge.coords[activeEdge.coords.length - 1],
        );
      }
    }

    const confidence = Math.max(0.1, Math.min(0.85, 1 - uncertaintyM / MAX_DR_UNCERTAINTY_M));
    return {
      lon: estLon,
      lat: estLat,
      edgeId: activeEdge.id,
      roadBearingDeg: Math.round(bearing * 10) / 10,
      confidence: Math.round(confidence * 100) / 100,
      uncertaintyM: Math.round(uncertaintyM * 10) / 10,
      source: "dead_reckoning",
      mode: "dead_reckoning",
      drElapsedSec: Math.round(elapsedSec * 10) / 10,
      warning: `Dead reckoning active (GPS lost ${Math.round(elapsedSec)}s; +/-${Math.round(uncertaintyM)}m bounded drift)`,
    };
  }
}
