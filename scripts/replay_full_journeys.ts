import fs from "node:fs";
import path from "node:path";
import { hubs, type Hub } from "../frontend/src/api";
import { buildOfflineGraphIndex, computeOfflineRoute, type OfflineEdge, type OfflineGraphPack } from "../frontend/src/offlineRouter";
import { buildTurnSteps, TurnNavigator } from "../frontend/src/turnByTurn";
import { discoverServicesAlongRoute } from "../frontend/src/routeServiceDiscovery";
import { OfflinePlaceSearchIndex } from "../frontend/src/offlineSearch";
import type { EssentialPlaceRecord } from "../frontend/src/landmarkNavigation";

const ROOT = fs.existsSync(path.join(process.cwd(), "ml-assistant", "work", "ner_all_graph.json"))
  ? process.cwd()
  : path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const GRAPH_PATH = path.join(ROOT, "ml-assistant", "work", "ner_all_graph.json");
const PLACES_PATH = path.join(ROOT, "ml-assistant", "work", "ner_all_places.json");

function haversineM(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6_371_000;
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r;
  const dLon = (lon2 - lon1) * r;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function edgePolylineGeodesicM(e: OfflineEdge): number {
  let tot = 0;
  for (let i = 1; i < e.coords.length; i++) {
    tot += haversineM(e.coords[i - 1][0], e.coords[i - 1][1], e.coords[i][0], e.coords[i][1]);
  }
  return tot;
}

function sampleRouteFixes(edges: OfflineEdge[], stepSpacingM = 350, speedMps = 18): Array<{ lon: number; lat: number; timestampMs: number; speedMps: number }> {
  const pts: Array<[number, number]> = [];
  for (const e of edges) {
    for (const p of e.coords) {
      if (pts.length === 0 || pts[pts.length - 1][0] !== p[0] || pts[pts.length - 1][1] !== p[1]) {
        pts.push(p);
      }
    }
  }
  const fixes: Array<{ lon: number; lat: number; timestampMs: number; speedMps: number }> = [];
  let t = 1_764_280_000_000;
  if (pts.length === 0) return fixes;
  fixes.push({ lon: pts[0][0], lat: pts[0][1], timestampMs: t, speedMps });
  let accumSinceFix = 0;
  for (let i = 1; i < pts.length; i++) {
    const segM = haversineM(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    accumSinceFix += segM;
    if (accumSinceFix >= stepSpacingM || i === pts.length - 1) {
      t += Math.max(1000, Math.round((accumSinceFix / speedMps) * 1000));
      fixes.push({ lon: pts[i][0], lat: pts[i][1], timestampMs: t, speedMps });
      accumSinceFix = 0;
    }
  }
  return fixes;
}

function runCorridorReplay(
  name: string,
  from: Hub,
  to: Hub,
  index: ReturnType<typeof buildOfflineGraphIndex>,
  placesIdx: OfflinePlaceSearchIndex,
) {
  const res = computeOfflineRoute(index, {
    origin: { lon: hubs[from][0], lat: hubs[from][1] },
    destination: { lon: hubs[to][0], lat: hubs[to][1] },
    mode: "risk_weighted",
    riskAversion: "balanced",
  });
  const edges = res.detour.edges;
  const geomSumM = edges.reduce((acc, e) => acc + edgePolylineGeodesicM(e), 0);
  const steps = buildTurnSteps(edges);
  const stepsSumM = steps.reduce((acc, s) => acc + s.distanceM, 0);

  const nav = new TurnNavigator(edges, { graphIndex: index, routeRevision: 1 });
  const fixes = sampleRouteFixes(edges, 450, 20);

  let maxJumpPct = 0;
  let lastPct = 0;
  let reachedArrival = false;
  let offRouteTriggered = false;
  let nonMonotoneDrops = 0;
  let lastRem = Infinity;

  let firstOffRouteInfo: unknown = null;
  for (let fi = 0; fi < fixes.length; fi++) {
    const fx = fixes[fi];
    const p = nav.updatePosition({
      lon: fx.lon,
      lat: fx.lat,
      accuracyM: 6,
      speedMps: fx.speedMps,
      timestampMs: fx.timestampMs,
      locationValid: true,
    });
    if (!p) continue;
    const totalM = Math.max(1, res.detour.distanceM);
    const pct = Math.min(100, Math.round((p.distanceTravelledM / totalM) * 1000) / 10);
    if (pct - lastPct > maxJumpPct) maxJumpPct = pct - lastPct;
    lastPct = pct;
    if (p.remainingDistanceM > lastRem + 100) nonMonotoneDrops += 1;
    lastRem = Math.min(lastRem, p.remainingDistanceM);
    if (p.offRoute && !offRouteTriggered) {
      offRouteTriggered = true;
      firstOffRouteInfo = { fixIdx: fi, fx, travelledM: p.distanceTravelledM, crossTrackM: p.crossTrackErrorM, activeStep: p.activeStepIndex };
    }
    if (p.arrived || p.sessionState === "ARRIVED") reachedArrival = true;
  }

  const services = discoverServicesAlongRoute(placesIdx.getAll(), edges, index, {
    fuelRangeKm: 35,
    rankBy: "detour",
  });
  const reachables = services.filter((s) => s.reachability === "road_verified" || s.reachability === "approximate_road_association").length;

  return {
    corridor: name,
    edgesCount: edges.length,
    maneuverCount: steps.length,
    routerDistanceKm: Number((res.detour.distanceM / 1000).toFixed(2)),
    geodesicSumKm: Number((geomSumM / 1000).toFixed(2)),
    stepsDistanceKm: Number((stepsSumM / 1000).toFixed(2)),
    distanceErrorM: Math.round(Math.abs(stepsSumM - res.detour.distanceM)),
    sampledFixes: fixes.length,
    finalPercent: lastPct,
    maxJumpPct,
    reachedArrival,
    offRouteTriggered,
    firstOffRouteInfo,
    nonMonotoneDrops,
    servicesFound: services.length,
    servicesRoadVerified: reachables,
  };
}

function makeEdge(
  id: number,
  u: number,
  v: number,
  coords: [number, number][],
  name: string | null,
  ref: string | null = null,
): OfflineEdge {
  let len = 0;
  for (let i = 1; i < coords.length; i++) {
    len += haversineM(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  const lengthM = Math.round(len);
  return {
    id,
    u,
    v,
    lengthM,
    speedKmh: 50,
    travelSec: lengthM / (50 / 3.6),
    slopeDeg: 1,
    risk: 0.1,
    floodRisk: 0,
    blocked: false,
    singleLane: false,
    oneway: false,
    hgvAllowed: true,
    maxWeightT: null,
    maxHeightM: null,
    osmWayId: id,
    osmWayIds: [id],
    name,
    highwayRef: ref,
    physicalKey: `k-${id}`,
    highwayType: "primary",
    bridge: false,
    tunnel: false,
    coords,
  };
}

function runStressSuite(index: ReturnType<typeof buildOfflineGraphIndex>, placesIdx: OfflinePlaceSearchIndex, sampleEdges: readonly OfflineEdge[]) {
  const stress: Record<string, unknown> = {};

  // 1. Unequal edge length geometry projection: [10m, 990m]
  const p0: [number, number] = [91.74, 26.14];
  const dLon1000 = 1000 / (111_320 * Math.cos((26.14 * Math.PI) / 180));
  const p10: [number, number] = [91.74 + dLon1000 * 0.01, 26.14];
  const p1000: [number, number] = [91.74 + dLon1000, 26.14];
  const uEdge = makeEdge(9001, 1, 2, [p0, p10, p1000], "NH27 Unequal", "NH27");
  const uNav = new TurnNavigator([uEdge], { routeRevision: 10 });
  const uProg = uNav.updatePosition({ lon: p10[0], lat: p10[1], accuracyM: 4, locationValid: true, timestampMs: 1000 });
  stress.unequal_10m_990m = {
    travelledM: uProg?.distanceTravelledM ?? -1,
    expectedApproxM: 10,
    pass: Boolean(uProg && uProg.distanceTravelledM >= 5 && uProg.distanceTravelledM <= 25),
  };

  // 2. Stationary jitter suppression (< 3m shouldn't advance route when speed ~ 0)
  const navBase = new TurnNavigator([uEdge], { routeRevision: 11 });
  navBase.updatePosition({ lon: p10[0], lat: p10[1], accuracyM: 5, speedMps: 0.2, timestampMs: 2000, locationValid: true });
  const pJit = navBase.updatePosition({ lon: p10[0] + 0.00001, lat: p10[1] + 0.00001, accuracyM: 6, speedMps: 0.1, timestampMs: 4000, locationValid: true });
  stress.stationary_jitter = { travelledM: pJit?.distanceTravelledM ?? -1, pass: Boolean(pJit && pJit.distanceTravelledM < 25) };

  // 3. First/Mid/Final turn miss (off-route > 120m triggers reroute flag)
  navBase.updatePosition({ lon: p10[0], lat: p10[1] + 0.003, accuracyM: 5, timestampMs: 5000, locationValid: true });
  const offProg = navBase.updatePosition({ lon: p10[0], lat: p10[1] + 0.003, accuracyM: 5, timestampMs: 6000, locationValid: true });
  stress.turn_miss_off_route = {
    offRoute: offProg?.offRoute ?? false,
    crossTrackM: offProg?.crossTrackErrorM ?? 0,
    pass: Boolean(offProg && offProg.offRoute && offProg.crossTrackErrorM > 150),
  };

  // 4. Temporary GPS loss (degraded/lost fix never shows active guidance as full GNSS fix)
  navBase.updatePosition({ lon: p10[0], lat: p10[1], accuracyM: 5, timestampMs: 7000, locationValid: true });
  const gpsLost = navBase.updatePosition({ lon: p10[0], lat: p10[1], accuracyM: 999, timestampMs: 40_000, locationValid: true, degraded: true });
  stress.temp_gps_outage = { state: gpsLost?.sessionState ?? "null", pass: gpsLost?.sessionState === "LOCATION_DEGRADED" };

  // 5. Pause & resume lifecycle
  navBase.pause();
  const whilePaused = navBase.updatePosition({ lon: p1000[0], lat: p1000[1], accuracyM: 4, timestampMs: 80_000, locationValid: true });
  navBase.resume();
  stress.pause_resume_lifecycle = { suppressedWhilePaused: whilePaused === null, pass: whilePaused === null };

  // 6. Hairpin bend detection
  const hairpinEdges = [
    makeEdge(9101, 1, 2, [[91.74, 26.14], [91.745, 26.14]], "Approach St", null),
    makeEdge(9102, 2, 3, [[91.745, 26.14], [91.7405, 26.1404]], "Switchback Return", null),
  ];
  const hairpinSteps = buildTurnSteps(hairpinEdges);
  stress.hairpin_maneuver = {
    steps: hairpinSteps.map((s) => s.kind),
    pass: hairpinSteps.some((s) => s.kind === "uturn" || s.kind === "sharp_left" || s.kind === "sharp_right"),
  };

  // 7. Hospital road discovery using real graph & real places
  const hospDiscovery = discoverServicesAlongRoute(placesIdx.getAll(), sampleEdges, index, {
    subcategories: ["hospital"],
    maxResults: 5,
  });
  stress.real_hospital_discovery = {
    count: hospDiscovery.length,
    sample: hospDiscovery[0]
      ? { name: hospDiscovery[0].place.name, reachability: hospDiscovery[0].reachability, roadM: hospDiscovery[0].roadTravelDistanceM }
      : null,
    pass: hospDiscovery.length > 0,
  };

  return stress;
}

function main() {
  if (!fs.existsSync(GRAPH_PATH) || !fs.existsSync(PLACES_PATH)) {
    throw new Error("Missing ner_all_graph.json or ner_all_places.json in ml-assistant/work/");
  }
  const graphPack = JSON.parse(fs.readFileSync(GRAPH_PATH, "utf-8")) as OfflineGraphPack;
  const placesPayload = JSON.parse(fs.readFileSync(PLACES_PATH, "utf-8")) as { places: EssentialPlaceRecord[] };
  const index = buildOfflineGraphIndex(graphPack);
  const placesIdx = new OfflinePlaceSearchIndex(placesPayload.places);

  const pairs: Array<[string, Hub, Hub]> = [
    ["Assam -> Manipur (Guwahati to Imphal)", "Guwahati", "Imphal"],
    ["Assam -> Arunachal Pradesh (Guwahati to Itanagar)", "Guwahati", "Itanagar"],
    ["Assam -> Meghalaya (Guwahati to Shillong)", "Guwahati", "Shillong"],
    ["Assam -> Mizoram (Silchar to Aizawl)", "Silchar", "Aizawl"],
    ["Assam -> Nagaland (Guwahati to Kohima)", "Guwahati", "Kohima"],
    ["Assam -> Sikkim (Guwahati to Gangtok)", "Guwahati", "Gangtok"],
    ["Assam -> Tripura (Silchar to Agartala)", "Silchar", "Agartala"],
    ["Assam Internal Trunk (Guwahati to Dibrugarh)", "Guwahati", "Dibrugarh"],
  ];

  const corridors = pairs.map(([name, o, d]) => runCorridorReplay(name, o, d, index, placesIdx));
  const sampleRoute = computeOfflineRoute(index, {
    origin: { lon: hubs.Guwahati[0], lat: hubs.Guwahati[1] },
    destination: { lon: hubs.Shillong[0], lat: hubs.Shillong[1] },
    mode: "fastest",
    riskAversion: "balanced",
  });
  const stress = runStressSuite(index, placesIdx, sampleRoute.detour.edges);

  const report = {
    generated_at: new Date().toISOString(),
    graph_nodes: graphPack.node_count,
    graph_edges: graphPack.edge_count,
    places_loaded: placesIdx.size,
    corridors,
    stress,
    all_corridors_arrived: corridors.every((c) => c.reachedArrival && c.distanceErrorM <= 25 && !c.offRouteTriggered),
    all_stress_passed: Object.values(stress).every((v) => (typeof (v as { pass?: boolean }).pass === "boolean" ? (v as { pass: boolean }).pass : true)),
  };

  const outJson = path.join(ROOT, "ml-assistant", "reports", "v51_full_journey_replay.json");
  fs.mkdirSync(path.dirname(outJson), { recursive: true });
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.all_corridors_arrived || !report.all_stress_passed) {
    process.exitCode = 1;
  }
}

main();
