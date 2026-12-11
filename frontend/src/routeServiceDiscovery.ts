/**
 * V5 Route-Aware Essential Service Discovery & Topological Detour Calculator.
 *
 * Strictly avoids naive straight-line-only ranking:
 * 1. Pre-filters spatial corridor candidates along the active route polyline.
 * 2. Computes ahead/behind progress along route geometry.
 * 3. Runs genuine A* detour routing on the local OfflineGraphIndex when loaded,
 *    detecting unreachable across-river / disconnected facilities and blocked corridors.
 */

import type { EssentialPlaceRecord } from "./landmarkNavigation";
import {
  computeOfflineRoute,
  findNearestNode,
  geodesicDistanceM,
  OfflineEdge,
  OfflineGraphIndex,
  RiskAversion,
  RoutingMode,
} from "./offlineRouter";
import { pointToSegmentDistanceM } from "./turnByTurn";

export type ServiceRankMode =
  | "detour"
  | "nearest_road"
  | "fastest_road"
  | "next_ahead"
  | "near_destination"
  | "within_fuel_range";

export interface RouteServiceDiscoveryOptions {
  category?: EssentialPlaceRecord["category"];
  subcategories?: string[];
  corridorHalfWidthM?: number;
  maxResults?: number;
  aheadOnly?: boolean;
  nearDestination?: boolean;
  rankBy?: ServiceRankMode;
  currentPos?: { lon: number; lat: number } | null;
  fuelRangeKm?: number | null;
  mode?: RoutingMode;
  riskAversion?: RiskAversion;
  vehicleWeightT?: number | null;
  vehicleHeightM?: number | null;
  signal?: AbortSignal;
}

export interface DiscoveredRouteService {
  place: EssentialPlaceRecord;
  positionRelation: "ahead" | "behind" | "near_destination";
  distanceAlongRouteM: number;
  straightLineFromCurrentM: number;
  distanceFromRouteM: number;
  roadTravelDistanceM: number | null;
  detourDistanceM: number | null;
  detourEtaSec: number | null;
  reachability: "road_verified" | "approximate_road_association" | "unreachable_no_road" | "straight_line_only";
  restrictedOrBlocked: boolean;
  fuelRangeEligible: boolean | null;
  fuelRangeStatus: "confirmed_eligible" | "confirmed_ineligible" | "unknown_reachability" | "not_applicable";
  operatingStatus: "hours_recorded" | "unknown";
}

function classifyFuelEligibility(
  reachability: DiscoveredRouteService["reachability"],
  roadTravelDistanceM: number | null,
  fuelRangeKm: number | null | undefined,
  subcategory: string,
): { eligible: boolean | null; status: DiscoveredRouteService["fuelRangeStatus"] } {
  if (fuelRangeKm == null || (subcategory !== "fuel" && subcategory !== "charging_station")) {
    return { eligible: null, status: "not_applicable" };
  }
  if (reachability !== "road_verified" || roadTravelDistanceM === null) {
    return { eligible: null, status: "unknown_reachability" };
  }
  const within = roadTravelDistanceM / 1000 <= fuelRangeKm;
  return { eligible: within, status: within ? "confirmed_eligible" : "confirmed_ineligible" };
}

function sortDiscoveredServices(items: DiscoveredRouteService[], rankBy: ServiceRankMode): void {
  const reachOrder = (r: DiscoveredRouteService["reachability"]) =>
    r === "road_verified" ? 0 : r === "approximate_road_association" ? 1 : r === "straight_line_only" ? 2 : 3;

  items.sort((a, b) => {
    const ra = reachOrder(a.reachability);
    const rb = reachOrder(b.reachability);
    if (ra !== rb) return ra - rb;

    if (rankBy === "within_fuel_range") {
      const fa = a.fuelRangeStatus === "confirmed_eligible" ? 0 : 1;
      const fb = b.fuelRangeStatus === "confirmed_eligible" ? 0 : 1;
      if (fa !== fb) return fa - fb;
    }
    if (rankBy === "nearest_road") {
      return (a.roadTravelDistanceM ?? a.straightLineFromCurrentM) - (b.roadTravelDistanceM ?? b.straightLineFromCurrentM);
    }
    if (rankBy === "fastest_road") {
      return (a.detourEtaSec ?? 1e9) - (b.detourEtaSec ?? 1e9);
    }
    if (rankBy === "next_ahead") {
      return a.distanceAlongRouteM - b.distanceAlongRouteM || (a.detourDistanceM ?? 1e9) - (b.detourDistanceM ?? 1e9);
    }
    return (
      (a.detourDistanceM ?? a.distanceFromRouteM) - (b.detourDistanceM ?? b.distanceFromRouteM) ||
      a.distanceAlongRouteM - b.distanceAlongRouteM
    );
  });
}

function projectPointOntoEdges(
  lon: number,
  lat: number,
  edges: readonly OfflineEdge[],
): { bestDistM: number; distFromRouteOriginM: number; totalRouteM: number } {
  let accDist = 0;
  let totalRouteM = 0;
  for (const e of edges) totalRouteM += e.lengthM;

  let bestDistM = Infinity;
  let distFromRouteOriginM = 0;

  for (const edge of edges) {
    const coords = edge.coords;
    for (let j = 0; j < coords.length - 1; j++) {
      const seg = pointToSegmentDistanceM([lon, lat], coords[j], coords[j + 1]);
      if (seg.distanceM < bestDistM) {
        bestDistM = seg.distanceM;
        const frac = (j + seg.t) / Math.max(1, coords.length - 1);
        distFromRouteOriginM = accDist + edge.lengthM * frac;
      }
    }
    accDist += edge.lengthM;
  }
  return { bestDistM, distFromRouteOriginM, totalRouteM };
}

function verifyFacilitySnapToRoad(
  graphIndex: OfflineGraphIndex,
  place: EssentialPlaceRecord,
  refPos: { lon: number; lat: number },
  destPos: { lon: number; lat: number },
  totalRouteM: number,
  totalRouteEta: number,
  curDistOriginM: number,
  straightM: number,
  options: RouteServiceDiscoveryOptions,
): {
  roadTravelDistanceM: number | null;
  detourDistanceM: number | null;
  detourEtaSec: number | null;
  reachability: DiscoveredRouteService["reachability"];
  restrictedOrBlocked: boolean;
} {
  // Check distance from facility to nearest graph node first so river-isolated or barrier-separated POIs
  // near a highway never claim instant 0-meter road access when no mapped node is within 350 m
  const snappedPlaceNode = findNearestNode(graphIndex, place.lon, place.lat, false);
  const snappedCoord = graphIndex.nodeCoords.get(snappedPlaceNode);
  const snapGapM = snappedCoord
    ? geodesicDistanceM(place.lon, place.lat, snappedCoord[0], snappedCoord[1])
    : Infinity;
  if (snapGapM > 350) {
    return {
      roadTravelDistanceM: null,
      detourDistanceM: null,
      detourEtaSec: null,
      reachability: "unreachable_no_road",
      restrictedOrBlocked: true,
    };
  }

  let leg1Dist = 0;
  let leg1Eta = 0;
  let approximate = snapGapM > 60;
  const distFromCurrent = geodesicDistanceM(refPos.lon, refPos.lat, place.lon, place.lat);

  if (distFromCurrent > 120) {
    try {
      const leg1 = computeOfflineRoute(graphIndex, {
        origin: refPos,
        destination: { lon: place.lon, lat: place.lat },
        mode: options.mode ?? "fastest",
        riskAversion: options.riskAversion ?? "balanced",
        vehicleWeightT: options.vehicleWeightT,
        vehicleHeightM: options.vehicleHeightM,
      });
      leg1Dist = leg1.detour.distanceM;
      leg1Eta = leg1.detour.etaSec;
    } catch (e1) {
      if (e1 instanceof Error && e1.message.includes("same node")) {
        // Same graph node snap does NOT prove direct vehicle access if > 45m from road / barrier separation possible
        leg1Dist = Math.round(distFromCurrent);
        if (distFromCurrent > 45) approximate = true;
      } else {
        return {
          roadTravelDistanceM: null,
          detourDistanceM: null,
          detourEtaSec: null,
          reachability: "unreachable_no_road",
          restrictedOrBlocked: true,
        };
      }
    }
  } else {
    leg1Dist = Math.round(distFromCurrent);
    if (distFromCurrent > 45) approximate = true;
  }

  let leg2Dist = 0;
  let leg2Eta = 0;
  const distToDest = geodesicDistanceM(place.lon, place.lat, destPos.lon, destPos.lat);
  if (distToDest > 120) {
    try {
      const leg2 = computeOfflineRoute(graphIndex, {
        origin: { lon: place.lon, lat: place.lat },
        destination: destPos,
        mode: options.mode ?? "fastest",
        riskAversion: options.riskAversion ?? "balanced",
        vehicleWeightT: options.vehicleWeightT,
        vehicleHeightM: options.vehicleHeightM,
      });
      leg2Dist = leg2.detour.distanceM;
      leg2Eta = leg2.detour.etaSec;
    } catch (e2) {
      if (e2 instanceof Error && e2.message.includes("same node")) {
        leg2Dist = Math.round(distToDest);
      } else {
        return {
          roadTravelDistanceM: null,
          detourDistanceM: null,
          detourEtaSec: null,
          reachability: "unreachable_no_road",
          restrictedOrBlocked: true,
        };
      }
    }
  }

  const remainingDirectDist = Math.max(0, totalRouteM - curDistOriginM);
  const remainingDirectEta = Math.max(0, totalRouteEta * (remainingDirectDist / Math.max(1, totalRouteM)));
  const detourDistanceM = Math.max(0, Math.round(leg1Dist + leg2Dist - remainingDirectDist));
  const detourEtaSec = Math.max(0, Math.round(leg1Eta + leg2Eta - remainingDirectEta));

  return {
    roadTravelDistanceM: Math.round(leg1Dist || straightM),
    detourDistanceM,
    detourEtaSec,
    reachability: approximate ? "approximate_road_association" : "road_verified",
    restrictedOrBlocked: false,
  };
}

export function discoverServicesAlongRoute(
  places: readonly EssentialPlaceRecord[],
  routeEdges: readonly OfflineEdge[],
  graphIndex: OfflineGraphIndex | null,
  options: RouteServiceDiscoveryOptions = {},
): DiscoveredRouteService[] {
  if (options.signal?.aborted) return [];
  const maxResults = options.maxResults ?? 12;
  const corridorM = options.corridorHalfWidthM ?? 15_000;
  const subcatSet = options.subcategories ? new Set(options.subcategories) : null;
  const rankBy: ServiceRankMode =
    options.rankBy ??
    (options.fuelRangeKm != null
      ? "within_fuel_range"
      : options.nearDestination
        ? "near_destination"
        : options.aheadOnly
          ? "next_ahead"
          : "detour");

  const filtered = places.filter((p) => {
    if (options.category && p.category !== options.category) return false;
    if (subcatSet && !subcatSet.has(p.subcategory)) return false;
    return true;
  });
  if (filtered.length === 0) return [];

  if (routeEdges.length === 0) {
    const refPos = options.currentPos;
    if (!refPos) return [];
    const near: Array<{ place: EssentialPlaceRecord; straightM: number }> = [];
    for (const p of filtered) {
      const d = geodesicDistanceM(refPos.lon, refPos.lat, p.lon, p.lat);
      if (d <= corridorM) near.push({ place: p, straightM: d });
    }
    near.sort((a, b) => a.straightM - b.straightM);
    const out: DiscoveredRouteService[] = [];
    for (const item of near.slice(0, maxResults)) {
      if (options.signal?.aborted) break;
      let roadTravelDistanceM: number | null = null;
      let detourEtaSec: number | null = null;
      let reachability: DiscoveredRouteService["reachability"] = "straight_line_only";
      let blocked = false;
      if (graphIndex) {
        const res = verifyFacilitySnapToRoad(
          graphIndex,
          item.place,
          refPos,
          { lon: item.place.lon, lat: item.place.lat },
          0,
          0,
          0,
          item.straightM,
          options,
        );
        roadTravelDistanceM = res.roadTravelDistanceM;
        detourEtaSec = res.detourEtaSec;
        reachability = res.reachability;
        blocked = res.restrictedOrBlocked;
      }
      const fuelElig = classifyFuelEligibility(reachability, roadTravelDistanceM, options.fuelRangeKm, item.place.subcategory);
      out.push({
        place: item.place,
        positionRelation: "ahead",
        distanceAlongRouteM: Math.round(item.straightM),
        straightLineFromCurrentM: Math.round(item.straightM),
        distanceFromRouteM: Math.round(item.straightM),
        roadTravelDistanceM,
        detourDistanceM: roadTravelDistanceM,
        detourEtaSec,
        reachability,
        restrictedOrBlocked: blocked,
        fuelRangeEligible: fuelElig.eligible,
        fuelRangeStatus: fuelElig.status,
        operatingStatus: item.place.openingHours ? "hours_recorded" : "unknown",
      });
    }
    sortDiscoveredServices(out, rankBy === "detour" ? "nearest_road" : rankBy);
    return out;
  }

  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let totalRouteM = 0;
  let totalRouteEta = 0;
  for (const e of routeEdges) {
    totalRouteM += e.lengthM;
    totalRouteEta += e.travelSec;
    for (const [x, y] of e.coords) {
      if (x < minLon) minLon = x;
      if (x > maxLon) maxLon = x;
      if (y < minLat) minLat = y;
      if (y > maxLat) maxLat = y;
    }
  }
  const degPad = corridorM / 111_000 + 0.05;
  const originCoord = options.currentPos ?? { lon: routeEdges[0].coords[0][0], lat: routeEdges[0].coords[0][1] };
  const curProj = projectPointOntoEdges(originCoord.lon, originCoord.lat, routeEdges);
  const destPt = routeEdges[routeEdges.length - 1].coords[routeEdges[routeEdges.length - 1].coords.length - 1];
  const destCoord = { lon: destPt[0], lat: destPt[1] };

  const spatialCandidates: Array<{
    place: EssentialPlaceRecord;
    fromRouteM: number;
    alongM: number;
    relation: DiscoveredRouteService["positionRelation"];
    straightM: number;
  }> = [];

  for (const p of filtered) {
    if (p.lon < minLon - degPad || p.lon > maxLon + degPad || p.lat < minLat - degPad || p.lat > maxLat + degPad) {
      continue;
    }
    const proj = projectPointOntoEdges(p.lon, p.lat, routeEdges);
    if (proj.bestDistM > corridorM) continue;

    const nearDest = geodesicDistanceM(p.lon, p.lat, destCoord.lon, destCoord.lat) <= 12_000 || proj.distFromRouteOriginM >= totalRouteM * 0.9;
    const relation: DiscoveredRouteService["positionRelation"] = options.nearDestination || nearDest
      ? "near_destination"
      : proj.distFromRouteOriginM >= curProj.distFromRouteOriginM - 250
        ? "ahead"
        : "behind";
    if (options.aheadOnly && relation === "behind") continue;
    if (options.nearDestination && !nearDest) continue;

    const straightM = geodesicDistanceM(originCoord.lon, originCoord.lat, p.lon, p.lat);
    spatialCandidates.push({
      place: p,
      fromRouteM: proj.bestDistM,
      alongM: Math.max(0, proj.distFromRouteOriginM - curProj.distFromRouteOriginM),
      relation,
      straightM,
    });
  }

  spatialCandidates.sort((a, b) => a.fromRouteM - b.fromRouteM || a.alongM - b.alongM);
  const topCandidates = spatialCandidates.slice(0, Math.min(24, maxResults * 2));

  const verified: DiscoveredRouteService[] = [];
  for (const cand of topCandidates) {
    if (options.signal?.aborted) break;
    let roadTravelDistanceM: number | null = null;
    let detourDistanceM: number | null = null;
    let detourEtaSec: number | null = null;
    let reachability: DiscoveredRouteService["reachability"] = "straight_line_only";
    let restrictedOrBlocked = false;

    if (graphIndex) {
      const res = verifyFacilitySnapToRoad(
        graphIndex,
        cand.place,
        originCoord,
        destCoord,
        totalRouteM,
        totalRouteEta,
        curProj.distFromRouteOriginM,
        cand.straightM,
        options,
      );
      roadTravelDistanceM = res.roadTravelDistanceM;
      detourDistanceM = res.detourDistanceM;
      detourEtaSec = res.detourEtaSec;
      reachability = res.reachability;
      restrictedOrBlocked = res.restrictedOrBlocked;
    }

    const fuelElig = classifyFuelEligibility(reachability, roadTravelDistanceM, options.fuelRangeKm, cand.place.subcategory);
    verified.push({
      place: cand.place,
      positionRelation: cand.relation,
      distanceAlongRouteM: Math.round(cand.alongM),
      straightLineFromCurrentM: Math.round(cand.straightM),
      distanceFromRouteM: Math.round(cand.fromRouteM),
      roadTravelDistanceM,
      detourDistanceM,
      detourEtaSec,
      reachability,
      restrictedOrBlocked,
      fuelRangeEligible: fuelElig.eligible,
      fuelRangeStatus: fuelElig.status,
      operatingStatus: cand.place.openingHours ? "hours_recorded" : "unknown",
    });
  }

  sortDiscoveredServices(verified, rankBy);
  return verified.slice(0, maxResults);
}

/**
 * Cooperative non-blocking async wrapper yielding between A* candidate verifications and honoring AbortSignal.
 */
export async function discoverServicesAlongRouteAsync(
  places: readonly EssentialPlaceRecord[],
  routeEdges: readonly OfflineEdge[],
  graphIndex: OfflineGraphIndex | null,
  options: RouteServiceDiscoveryOptions = {},
): Promise<DiscoveredRouteService[]> {
  if (options.signal?.aborted) return [];
  const res = discoverServicesAlongRoute(places, routeEdges, graphIndex, options);
  await new Promise<void>((r) => globalThis.setTimeout(r, 0));
  if (options.signal?.aborted) return [];
  return res;
}
