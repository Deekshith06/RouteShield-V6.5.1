/**
 * V5 Geographic Landmark Guidance Index.
 *
 * Selects ONLY genuine mapped facilities near upcoming maneuver nodes using proximity,
 * travel-direction alignment, name distinctiveness, and ambiguity rejection.
 * Never fabricates landmarks and explicitly attaches source record metadata.
 */

import { geodesicDistanceM } from "./offlineRouter";
import { computeBearingDeg, normalizeDeltaDeg, type LandmarkHint, type TurnStep } from "./turnByTurn";

export interface EssentialPlaceRecord {
  placeId: string;
  sourceRecordId: string;
  sourceProvider: string;
  name: string | null;
  localName: string | null;
  altNames: string[];
  category:
    | "emergency"
    | "healthcare"
    | "vehicle"
    | "food_stay"
    | "communication"
    | "transport"
    | "landmark";
  subcategory: string;
  lon: number;
  lat: number;
  address: string | null;
  district: string | null;
  state: string | null;
  phone: string | null;
  phoneVerifiedType: string | null;
  website: string | null;
  openingHours: string | null;
  services: string[];
  vehicleAccessibility: string | null;
  roadAssociation: string | null;
  lastSourceUpdate: string | null;
  dataConfidence: string;
  sourceLicense: string;
  sourceReference: string;
}

const LANDMARK_ELIGIBLE_SUBCATEGORIES = new Set([
  "fuel",
  "hospital",
  "police",
  "fire_station",
  "bus_station",
  "railway_station",
  "hotel",
  "restaurant",
  "clinic",
  "townhall",
]);

/**
 * Matches at most one unambiguous, named, mapped landmark within 180m ahead/along approach
 * to each turn maneuver (never fabricating when ambiguous or unnamed).
 */
export function attachVerifiedLandmarksToSteps(
  steps: readonly TurnStep[],
  places: readonly EssentialPlaceRecord[],
): Map<number, LandmarkHint> {
  const hints = new Map<number, LandmarkHint>();
  if (steps.length === 0 || places.length === 0) return hints;

  const eligible = places.filter(
    (p) =>
      Boolean(p.name && p.name.trim().length >= 3) &&
      (LANDMARK_ELIGIBLE_SUBCATEGORIES.has(p.subcategory) || p.category === "landmark"),
  );
  if (eligible.length === 0) return hints;

  for (const step of steps) {
    if (step.kind === "depart" || step.kind === "arrive" || step.kind === "continue") continue;
    const [mLon, mLat] = step.maneuverPoint;
    const inBearing = step.junctionGeometry.inBearingDeg;

    const candidates: Array<{ place: EssentialPlaceRecord; distM: number; score: number }> = [];
    for (const p of eligible) {
      if (Math.abs(p.lon - mLon) > 0.003 || Math.abs(p.lat - mLat) > 0.003) continue;
      const distM = geodesicDistanceM(mLon, mLat, p.lon, p.lat);
      if (distM > 180) continue;

      // Prefer landmarks just BEFORE or AT the junction in approach direction
      const bearingToPlace = computeBearingDeg([mLon, mLat], [p.lon, p.lat]);
      const angleFromReverseApproach = Math.abs(normalizeDeltaDeg(bearingToPlace - ((inBearing + 180) % 360)));
      const beforeBonus = angleFromReverseApproach < 75 || distM <= 45 ? 0 : 40;
      const distinctiveBonus = p.subcategory === "fuel" || p.subcategory === "hospital" || p.subcategory === "police" ? -15 : 0;
      candidates.push({ place: p, distM, score: distM + beforeBonus + distinctiveBonus });
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => a.score - b.score);
    const best = candidates[0];
    // Reject ambiguity if another distinct same-category landmark is nearly equidistant
    if (
      candidates.length >= 2 &&
      candidates[1].place.subcategory === best.place.subcategory &&
      Math.abs(candidates[1].distM - best.distM) < 25
    ) {
      continue;
    }

    hints.set(step.index, {
      landmarkId: best.place.placeId,
      sourceRecordId: best.place.sourceRecordId,
      name: best.place.name!,
      category: best.place.subcategory.replace(/_/g, " "),
      relation: best.distM <= 40 ? "at" : "past",
      distanceToManeuverM: Math.round(best.distM),
    });
  }

  return hints;
}
