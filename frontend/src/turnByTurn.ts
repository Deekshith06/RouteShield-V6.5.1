import { speakManeuverPriority } from "./offlineVoice";
/**
 * V5 Intelligent Route Guidance, Corridor Consolidation & Full-Journey State Machine.
 *
 * Scientific & Safety Guarantees:
 * - Consolidates consecutive compatible graph segments into coherent Valhalla/Odin-style maneuvers.
 * - Never fabricates street names, lane counts, bridges, tunnels, or GPS movement.
 * - Enforces forward-monotonic edge progression with heading & uncertainty awareness so GPS jitter,
 *   parallel roads, and loop crossings cannot falsely skip or repeat completed turns.
 * - Enters WAITING_FOR_LOCATION instead of faking Active Guidance when no valid position fix exists.
 */

import { geodesicDistanceM, OfflineEdge, OfflineGraphIndex } from "./offlineRouter";

export type ManeuverKind =
  | "depart"
  | "continue"
  | "continue_named"
  | "slight_left"
  | "turn_left"
  | "sharp_left"
  | "slight_right"
  | "turn_right"
  | "sharp_right"
  | "keep_left"
  | "keep_right"
  | "merge"
  | "exit_highway"
  | "enter_highway"
  | "roundabout"
  | "uturn"
  | "cross_bridge"
  | "enter_tunnel"
  | "arrive";

export type NavigationSessionState =
  | "ROUTE_READY"
  | "WAITING_FOR_LOCATION"
  | "NAVIGATING"
  | "APPROACHING_MANEUVER"
  | "EXECUTING_MANEUVER"
  | "MANEUVER_COMPLETED"
  | "OFF_ROUTE"
  | "RECALCULATING"
  | "LOCATION_DEGRADED"
  | "ARRIVED"
  | "PAUSED"
  | "STOPPED";

export type AnnouncementPhase = "none" | "initial" | "early" | "approaching" | "immediate" | "post_turn";

export interface JunctionGeometry {
  inBearingDeg: number;
  outBearingDeg: number;
  intersectingBearingsDeg: number[];
  isRoundabout: boolean;
  roundaboutExit: number | null;
  bridge: boolean;
  tunnel: boolean;
  highwayType: string;
}

export interface LandmarkHint {
  landmarkId: string;
  sourceRecordId: string;
  name: string;
  category: string;
  relation: "before" | "at" | "past";
  distanceToManeuverM: number;
}

export interface TurnStep {
  id: string;
  routeRevision: number;
  index: number;
  kind: ManeuverKind;
  instruction: string;
  roadName: string;
  hasExplicitRoadName: boolean;
  startPosition: [number, number];
  endPosition: [number, number];
  edgeIds: number[];
  distanceFromOriginM: number;
  cumulativeRouteDistanceM: number;
  distanceM: number;
  etaSec: number;
  maneuverPoint: [number, number];
  startEdgeIndex: number;
  endEdgeIndex: number;
  completionCondition: string;
  announcementState: AnnouncementPhase;
  junctionGeometry: JunctionGeometry;
  landmarkHint: LandmarkHint | null;
  manualLandmarkConfirmedAtMs: number | null;
  trafficControl?: "traffic_signals" | "stop" | "give_way" | "roundabout" | "highway_exit" | "marked_crossing" | null;
  turnLanes?: string | null;
  destinationSign?: string | null;
  verifiedPhoto?: {
    url: string;
    source: string;
    license: string;
    attribution: string;
    captureDate: string;
    distanceM: number;
    sha256: string;
  } | null;
}

export interface NavigationProgress {
  sessionState: NavigationSessionState;
  routeRevision: number;
  activeStep: TurnStep;
  nextStep: TurnStep | null;
  completedStepIds: string[];
  activeStepIndex: number;
  originalDistanceM?: number;
  distanceTravelledM: number;
  distanceToTurnM: number;
  remainingDistanceM: number;
  remainingEtaSec: number;
  estimatedArrivalTimeMs?: number;
  trafficAvailability?: string;
  observedSpeedMps?: number | null;
  accuracyM?: number | null;
  lastValidFixTimestampMs?: number | null;
  currentEdgeIndex?: number;
  lastEdgeT?: number;
  crossTrackErrorM: number;
  offRoute: boolean;
  arrived: boolean;
  locationValid: boolean;
  announcement: string | null;
  announcementPhase: AnnouncementPhase;
}

export interface PreviewStepMetrics {
  stepIndex: number;
  totalSteps: number;
  step: TurnStep;
  nextStep: TurnStep | null;
  totalDistanceM: number;
  plannedTravelledM: number;
  plannedRemainingM: number;
  plannedRemainingEtaSec: number;
  estimatedArrivalTimeMs: number;
}

export function computePreviewStepMetrics(
  steps: readonly TurnStep[],
  previewIndex: number,
  nowMs = Date.now(),
): PreviewStepMetrics | null {
  if (steps.length === 0) return null;
  const clamped = Math.max(0, Math.min(steps.length - 1, previewIndex));
  const step = steps[clamped];
  const nextStep = clamped + 1 < steps.length ? steps[clamped + 1] : null;
  const totalDistanceM = steps[steps.length - 1]?.cumulativeRouteDistanceM ?? 0;
  const plannedTravelledM = Math.max(0, Math.min(totalDistanceM, step.distanceFromOriginM));
  const plannedRemainingM = Math.max(0, totalDistanceM - plannedTravelledM);
  let remEta = 0;
  for (let i = clamped; i < steps.length; i += 1) {
    remEta += steps[i].etaSec;
  }
  return {
    stepIndex: clamped,
    totalSteps: steps.length,
    step,
    nextStep,
    totalDistanceM,
    plannedTravelledM,
    plannedRemainingM,
    plannedRemainingEtaSec: Math.round(remEta),
    estimatedArrivalTimeMs: nowMs + Math.round(remEta) * 1000,
  };
}

export interface BuildTurnStepsOptions {
  graphIndex?: OfflineGraphIndex | null;
  routeRevision?: number;
}

export function computeBearingDeg(from: [number, number], to: [number, number]): number {
  const rad = Math.PI / 180;
  const lon1 = from[0] * rad;
  const lat1 = from[1] * rad;
  const lon2 = to[0] * rad;
  const lat2 = to[1] * rad;
  const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function normalizeDeltaDeg(deltaDeg: number): number {
  return ((deltaDeg + 540) % 360) - 180;
}

function edgeOutBearingDeg(edge: OfflineEdge): number {
  const coords = edge.coords;
  if (coords.length < 2) return 0;
  // Walk up to 35m along edge to stabilize bearing over short curve vertices
  const start = coords[0];
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    acc += geodesicDistanceM(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    if (acc >= 35 || i === coords.length - 1) {
      return computeBearingDeg(start, coords[i]);
    }
  }
  return computeBearingDeg(start, coords[coords.length - 1]);
}

function edgeInBearingDeg(edge: OfflineEdge): number {
  const coords = edge.coords;
  if (coords.length < 2) return 0;
  const end = coords[coords.length - 1];
  let acc = 0;
  for (let i = coords.length - 2; i >= 0; i--) {
    acc += geodesicDistanceM(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]);
    if (acc >= 35 || i === 0) {
      return computeBearingDeg(coords[i], end);
    }
  }
  return computeBearingDeg(coords[0], end);
}

export function classifyTurnDelta(deltaDeg: number): ManeuverKind {
  const norm = normalizeDeltaDeg(deltaDeg);
  const abs = Math.abs(norm);
  if (abs < 24) return "continue";
  if (abs >= 152) return "uturn";
  if (norm < 0) {
    if (abs < 50) return "slight_left";
    if (abs < 122) return "turn_left";
    return "sharp_left";
  }
  if (abs < 50) return "slight_right";
  if (abs < 122) return "turn_right";
  return "sharp_right";
}

function normalizedRoadIdentity(edge: OfflineEdge): string {
  const ref = (edge.highwayRef ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const name = (edge.name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (ref && name) return `${ref}|${name}`;
  return ref || name || "";
}

function roadsShareCorridorIdentity(a: OfflineEdge, b: OfflineEdge): boolean {
  const idA = normalizedRoadIdentity(a);
  const idB = normalizedRoadIdentity(b);
  if (idA === idB) return true;
  const refA = (a.highwayRef ?? "").trim().toUpperCase();
  const refB = (b.highwayRef ?? "").trim().toUpperCase();
  if (refA && refB && (refA === refB || refA.includes(refB) || refB.includes(refA))) {
    return true;
  }
  // Unnamed continuous road without a named turn transition shares corridor when classes match or stay minor
  if (!idA && !idB) return true;
  return false;
}

function edgeDisplayRoad(edge: OfflineEdge): { label: string; explicit: boolean } {
  const ref = (edge.highwayRef ?? "").trim();
  const name = (edge.name ?? "").trim();
  if (ref && name && !name.toLowerCase().includes(ref.toLowerCase())) {
    return { label: `${ref} (${name})`, explicit: true };
  }
  if (ref || name) {
    return { label: ref || name, explicit: true };
  }
  const cls = edge.highwayType ?? "road";
  if (cls === "motorway" || cls === "trunk") return { label: "trunk highway", explicit: false };
  if (cls.endsWith("_link")) return { label: "connector ramp", explicit: false };
  if (cls === "primary") return { label: "primary highway", explicit: false };
  return { label: "current road", explicit: false };
}

function isLinkClass(hwy?: string): boolean {
  return Boolean(hwy && hwy.endsWith("_link"));
}

function isTrunkOrMotorway(hwy?: string): boolean {
  return hwy === "motorway" || hwy === "trunk";
}

function collectJunctionBranches(
  prev: OfflineEdge,
  curr: OfflineEdge,
  graphIndex?: OfflineGraphIndex | null,
): { bearings: number[]; forwardForkCount: number; branchCount: number } {
  if (curr.junctionBearingsDeg && curr.junctionBearingsDeg.length > 0) {
    const outB = edgeOutBearingDeg(curr);
    const forward = curr.junctionBearingsDeg.filter(
      (b) => Math.abs(normalizeDeltaDeg(b - outB)) < 60,
    ).length;
    return {
      bearings: curr.junctionBearingsDeg,
      forwardForkCount: Math.max(1, forward),
      branchCount: curr.junctionBearingsDeg.length,
    };
  }
  if (!graphIndex) {
    return {
      bearings: [(edgeInBearingDeg(prev) + 180) % 360, edgeOutBearingDeg(curr)],
      forwardForkCount: 1,
      branchCount: 2,
    };
  }
  const bearings: number[] = [];
  const outEdges = graphIndex.adjacency.get(curr.u) ?? [];
  for (const e of outEdges) {
    bearings.push(edgeOutBearingDeg(e));
  }
  // Include reverse approach ray so diagrams show incoming leg clearly
  const reverseIn = (edgeInBearingDeg(prev) + 180) % 360;
  bearings.push(reverseIn);
  const uniq: number[] = [];
  for (const b of bearings) {
    if (!uniq.some((u) => Math.abs(normalizeDeltaDeg(u - b)) < 12)) {
      uniq.push(Math.round(b * 10) / 10);
    }
  }
  const inB = edgeInBearingDeg(prev);
  const forwardBranches = (graphIndex.adjacency.get(curr.u) ?? []).filter((e) => {
    if (e.v === prev.u) return false;
    const d = Math.abs(normalizeDeltaDeg(edgeOutBearingDeg(e) - inB));
    return d < 55;
  }).length;
  return {
    bearings: uniq,
    forwardForkCount: Math.max(1, forwardBranches),
    branchCount: Math.max(uniq.length, graphIndex.adjacency.get(curr.u)?.length ?? 1),
  };
}

function determineTransitionKind(
  prev: OfflineEdge,
  curr: OfflineEdge,
  turnDelta: number,
  branches: { forwardForkCount: number; branchCount: number },
): { kind: ManeuverKind; roundaboutExit: number | null; shouldSplit: boolean } {
  const baseKind = classifyTurnDelta(turnDelta);
  const sameRoad = roadsShareCorridorIdentity(prev, curr);
  const prevUnnamed = !prev.name && !prev.highwayRef;
  const currUnnamed = !curr.name && !curr.highwayRef;

  if (!prev.bridge && curr.bridge && curr.lengthM >= 35) {
    return { kind: "cross_bridge", roundaboutExit: null, shouldSplit: true };
  }
  if (!prev.tunnel && curr.tunnel && curr.lengthM >= 25) {
    return { kind: "enter_tunnel", roundaboutExit: null, shouldSplit: true };
  }
  if (!isLinkClass(prev.highwayType) && isLinkClass(curr.highwayType) && isTrunkOrMotorway(prev.highwayType)) {
    return { kind: "exit_highway", roundaboutExit: null, shouldSplit: true };
  }
  if (isLinkClass(prev.highwayType) && isTrunkOrMotorway(curr.highwayType)) {
    return { kind: "merge", roundaboutExit: null, shouldSplit: true };
  }
  if (!isTrunkOrMotorway(prev.highwayType) && !isLinkClass(prev.highwayType) && isTrunkOrMotorway(curr.highwayType) && !sameRoad) {
    return { kind: "enter_highway", roundaboutExit: null, shouldSplit: true };
  }

  // Real decision intersection vs simple curve along continuous road
  const isDecisionPoint = branches.branchCount >= 3 || branches.forwardForkCount >= 2 || !sameRoad;

  if (!isDecisionPoint && Math.abs(turnDelta) < 75 && (sameRoad || (prevUnnamed && currUnnamed))) {
    return { kind: "continue", roundaboutExit: null, shouldSplit: false };
  }

  // Fork disambiguation when >=2 forward branches exist
  if (branches.forwardForkCount >= 2 && (baseKind === "slight_left" || baseKind === "slight_right")) {
    return {
      kind: baseKind === "slight_left" ? "keep_left" : "keep_right",
      roundaboutExit: null,
      shouldSplit: true,
    };
  }

  if (baseKind === "continue" && sameRoad) {
    return { kind: "continue", roundaboutExit: null, shouldSplit: false };
  }

  // Same-name straight continuity over unnamed/named minor class tweak without turn
  if (Math.abs(turnDelta) < 28 && prevUnnamed && currUnnamed && prev.highwayType === curr.highwayType) {
    return { kind: "continue", roundaboutExit: null, shouldSplit: false };
  }

  // When entering an explicitly named road at an intersection, keep continue_named clear
  const hasExplicitNewName = Boolean(curr.highwayRef || curr.name) && !sameRoad;
  if (baseKind === "continue" && hasExplicitNewName && branches.branchCount >= 3) {
    return { kind: "continue_named", roundaboutExit: null, shouldSplit: true };
  }
  if (baseKind === "continue" && branches.branchCount >= 3) {
    return { kind: "continue", roundaboutExit: null, shouldSplit: true };
  }
  if (baseKind === "continue") {
    return { kind: "continue", roundaboutExit: null, shouldSplit: false };
  }

  return { kind: baseKind, roundaboutExit: null, shouldSplit: true };
}

export function formatManeuverInstruction(
  kind: ManeuverKind,
  road: { label: string; explicit: boolean },
  roundaboutExit: number | null = null,
): string {
  const onto = road.explicit ? ` onto ${road.label}` : "";
  switch (kind) {
    case "depart":
      return road.explicit ? `Head toward corridor on ${road.label}` : `Follow ${road.label} toward destination`;
    case "continue":
      return road.explicit ? `Continue on ${road.label}` : "Continue straight through the junction";
    case "continue_named":
      return `Continue onto ${road.label}`;
    case "slight_left":
      return `Keep slightly left${onto}`;
    case "turn_left":
      return `Turn left${onto}`;
    case "sharp_left":
      return `Make a sharp left${onto}`;
    case "slight_right":
      return `Keep slightly right${onto}`;
    case "turn_right":
      return `Turn right${onto}`;
    case "sharp_right":
      return `Make a sharp right${onto}`;
    case "keep_left":
      return `Keep left at fork${onto}`;
    case "keep_right":
      return `Keep right at fork${onto}`;
    case "merge":
      return `Merge${onto}`;
    case "exit_highway":
      return road.explicit ? `Exit highway onto ${road.label}` : "Take the highway exit ramp";
    case "enter_highway":
      return road.explicit ? `Enter highway (${road.label})` : "Enter the main highway";
    case "roundabout": {
      const ord = roundaboutExit === 1 ? "1st" : roundaboutExit === 2 ? "2nd" : roundaboutExit === 3 ? "3rd" : `${roundaboutExit ?? 1}th`;
      return `At roundabout, take the ${ord} exit${onto}`;
    }
    case "uturn":
      return `Make a permitted U-turn${onto}`;
    case "cross_bridge":
      return road.explicit ? `Cross bridge on ${road.label}` : "Cross bridge ahead";
    case "enter_tunnel":
      return road.explicit ? `Enter tunnel on ${road.label}` : "Enter tunnel ahead";
    case "arrive":
      return "Arrive at destination corridor";
  }
}

export function buildTurnSteps(
  edges: OfflineEdge[],
  options: BuildTurnStepsOptions = {},
): TurnStep[] {
  if (edges.length === 0) return [];
  const rev = options.routeRevision ?? 1;
  const graphIndex = options.graphIndex ?? null;
  const steps: TurnStep[] = [];

  let curStartIdx = 0;
  let curKind: ManeuverKind = edges[0].bridge ? "cross_bridge" : edges[0].tunnel ? "enter_tunnel" : "depart";
  let curRoad = edgeDisplayRoad(edges[0]);
  let curDist = edges[0].lengthM;
  let curEta = edges[0].travelSec;
  let curPoint = edges[0].coords[0];
  let curDistFromOrigin = 0;
  let curRoundaboutExit: number | null = null;
  let curJunction: JunctionGeometry = {
    inBearingDeg: edgeOutBearingDeg(edges[0]),
    outBearingDeg: edgeOutBearingDeg(edges[0]),
    intersectingBearingsDeg: [edgeOutBearingDeg(edges[0])],
    isRoundabout: false,
    roundaboutExit: null,
    bridge: Boolean(edges[0].bridge),
    tunnel: Boolean(edges[0].tunnel),
    highwayType: edges[0].highwayType ?? "tertiary",
  };

  let runningRouteDist = edges[0].lengthM;

  const pushStep = (endEdgeIdx: number) => {
    const idx = steps.length;
    const edgeSlice = edges.slice(curStartIdx, endEdgeIdx + 1);
    const endPos = edges[endEdgeIdx].coords[edges[endEdgeIdx].coords.length - 1];
    steps.push({
      id: `rev${rev}-step${idx}-e${edges[curStartIdx].id}`,
      routeRevision: rev,
      index: idx,
      kind: curKind,
      instruction: formatManeuverInstruction(curKind, curRoad, curRoundaboutExit),
      roadName: curRoad.label,
      hasExplicitRoadName: curRoad.explicit,
      startPosition: curPoint,
      endPosition: endPos,
      edgeIds: edgeSlice.map((e) => e.id),
      distanceFromOriginM: Math.round(curDistFromOrigin),
      cumulativeRouteDistanceM: Math.round(curDistFromOrigin + curDist),
      distanceM: Math.round(curDist),
      etaSec: Math.round(curEta),
      maneuverPoint: curPoint,
      startEdgeIndex: curStartIdx,
      endEdgeIndex: endEdgeIdx,
      completionCondition:
        curKind === "depart"
          ? "Advance along initial corridor edge with positive heading"
          : `Pass maneuver node and traverse outgoing edge onto ${curRoad.label}`,
      announcementState: "none",
      junctionGeometry: curJunction,
      landmarkHint: null,
      manualLandmarkConfirmedAtMs: null,
    });
  };

  for (let i = 1; i < edges.length; i++) {
    const prev = edges[i - 1];
    const curr = edges[i];
    const inBearing = edgeInBearingDeg(prev);
    const outBearing = edgeOutBearingDeg(curr);
    const turnDelta = normalizeDeltaDeg(outBearing - inBearing);
    const branches = collectJunctionBranches(prev, curr, graphIndex);
    const transition = determineTransitionKind(prev, curr, turnDelta, branches);
    const nextRoad = edgeDisplayRoad(curr);

    if (!transition.shouldSplit) {
      curDist += curr.lengthM;
      curEta += curr.travelSec;
      runningRouteDist += curr.lengthM;
      // Upgrade road label if previously generic and we hit a named trunk/highway
      if (!curRoad.explicit && nextRoad.explicit) {
        curRoad = nextRoad;
      }
      continue;
    }

    pushStep(i - 1);

    curStartIdx = i;
    curKind = transition.kind;
    curRoundaboutExit = transition.roundaboutExit;
    curRoad = nextRoad;
    curDist = curr.lengthM;
    curEta = curr.travelSec;
    curPoint = curr.coords[0];
    curDistFromOrigin = runningRouteDist;
    curJunction = {
      inBearingDeg: Math.round(inBearing * 10) / 10,
      outBearingDeg: Math.round(outBearing * 10) / 10,
      intersectingBearingsDeg: branches.bearings,
      isRoundabout: curKind === "roundabout",
      roundaboutExit: curRoundaboutExit,
      bridge: Boolean(curr.bridge),
      tunnel: Boolean(curr.tunnel),
      highwayType: curr.highwayType ?? "tertiary",
    };
    runningRouteDist += curr.lengthM;
  }

  pushStep(edges.length - 1);

  const lastEdge = edges[edges.length - 1];
  const destPt = lastEdge.coords[lastEdge.coords.length - 1];
  steps.push({
    id: `rev${rev}-step${steps.length}-arrive`,
    routeRevision: rev,
    index: steps.length,
    kind: "arrive",
    instruction: formatManeuverInstruction("arrive", curRoad),
    roadName: curRoad.label,
    hasExplicitRoadName: curRoad.explicit,
    startPosition: destPt,
    endPosition: destPt,
    edgeIds: [lastEdge.id],
    distanceFromOriginM: Math.round(runningRouteDist),
    cumulativeRouteDistanceM: Math.round(runningRouteDist),
    distanceM: 0,
    etaSec: 0,
    maneuverPoint: destPt,
    startEdgeIndex: edges.length - 1,
    endEdgeIndex: edges.length - 1,
    completionCondition: "Within 45 m of destination endpoint with reliable fix",
    announcementState: "none",
    junctionGeometry: {
      inBearingDeg: edgeInBearingDeg(lastEdge),
      outBearingDeg: edgeInBearingDeg(lastEdge),
      intersectingBearingsDeg: [edgeInBearingDeg(lastEdge)],
      isRoundabout: false,
      roundaboutExit: null,
      bridge: false,
      tunnel: false,
      highwayType: lastEdge.highwayType ?? "tertiary",
    },
    landmarkHint: null,
    manualLandmarkConfirmedAtMs: null,
  });

  return steps;
}

export function geojsonFeaturesToOfflineEdges(
  features: ReadonlyArray<{
    geometry: { type: string; coordinates: unknown };
    properties?: Record<string, unknown> | null;
  }>,
): OfflineEdge[] {
  const edges: OfflineEdge[] = [];
  let seq = 1;
  for (const f of features) {
    if (f.geometry.type !== "LineString" || !Array.isArray(f.geometry.coordinates)) continue;
    const coords = (f.geometry.coordinates as unknown[])
      .filter((pt): pt is [number, number] => Array.isArray(pt) && pt.length >= 2)
      .map((pt) => [Number(pt[0]), Number(pt[1])] as [number, number]);
    if (coords.length < 2) continue;
    const p = f.properties ?? {};
    let lengthM = typeof p.length_m === "number" && p.length_m > 0 ? p.length_m : 0;
    if (lengthM <= 0) {
      for (let i = 1; i < coords.length; i++) {
        lengthM += geodesicDistanceM(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
      }
    }
    const speedKmh = typeof p.speed_kmh === "number" && p.speed_kmh > 0 ? p.speed_kmh : 45;
    const bearings =
      typeof p.junction_bearings === "string"
        ? p.junction_bearings
            .split(",")
            .map((v) => Number(v))
            .filter((n) => Number.isFinite(n))
        : undefined;
    const id = typeof p.id === "number" ? p.id : seq;
    edges.push({
      id,
      u: typeof p.u === "number" ? p.u : seq,
      v: typeof p.v === "number" ? p.v : seq + 1,
      lengthM: Math.max(1, lengthM),
      speedKmh,
      travelSec: (Math.max(1, lengthM) * 3.6) / speedKmh,
      slopeDeg: null,
      risk: typeof p.risk === "number" ? p.risk : null,
      floodRisk: null,
      blocked: Boolean(p.blocked),
      singleLane: Boolean(p.single_lane),
      hgvAllowed: true,
      maxWeightT: null,
      maxHeightM: null,
      osmWayId: null,
      osmWayIds: [],
      name: typeof p.name === "string" ? p.name : null,
      highwayRef: typeof p.ref === "string" ? p.ref : null,
      physicalKey: `geo:${id}`,
      coords,
      highwayType: typeof p.highway_type === "string" ? p.highway_type : "tertiary",
      bridge: Boolean(p.bridge),
      tunnel: Boolean(p.tunnel),
      oneway: Boolean(p.oneway),
      junctionBearingsDeg: bearings,
    });
    seq += 1;
  }
  return edges;
}

export function pointToSegmentDistanceM(
  point: [number, number],
  a: [number, number],
  b: [number, number],
): { distanceM: number; projected: [number, number]; t: number } {
  const cosLat = Math.cos((point[1] * Math.PI) / 180);
  const dx = (b[0] - a[0]) * cosLat;
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 1e-14) {
    t = (((point[0] - a[0]) * cosLat) * dx + (point[1] - a[1]) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
  }
  const proj: [number, number] = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  return {
    distanceM: geodesicDistanceM(point[0], point[1], proj[0], proj[1]),
    projected: proj,
    t,
  };
}

function computeEdgeCumLengths(coords: readonly [number, number][]): number[] {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(cum[i - 1] + geodesicDistanceM(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
  }
  return cum;
}

export class TurnNavigator {
  private steps: TurnStep[];
  private edges: OfflineEdge[];
  private edgeCumDists: number[][];
  private routeRevision: number;
  private totalRouteDistM: number;
  private sessionState: NavigationSessionState = "ROUTE_READY";
  private currentEdgeIdx = 0;
  private currentStepIdx = 0;
  private completedStepIds: string[] = [];
  private offRouteStreak = 0;
  private lastValidPos: [number, number] | null = null;
  private lastFixTimestampMs: number | null = null;
  private lastEdgeT = 0;
  private smoothedSpeedMps: number | null = null;
  private initialBriefingSpoken = false;
  private spokenKeys = new Set<string>();

  constructor(edges: OfflineEdge[], options: BuildTurnStepsOptions = {}) {
    this.edges = edges;
    this.edgeCumDists = edges.map((e) => computeEdgeCumLengths(e.coords));
    this.routeRevision = options.routeRevision ?? 1;
    this.steps = buildTurnSteps(edges, { ...options, routeRevision: this.routeRevision });
    this.totalRouteDistM = edges.reduce((acc, e) => acc + e.lengthM, 0);
  }

  getSteps(): readonly TurnStep[] {
    return this.steps;
  }

  setStepLandmarks(hintsByStepIndex: Map<number, LandmarkHint>): void {
    this.steps = this.steps.map((s) => ({
      ...s,
      landmarkHint: hintsByStepIndex.get(s.index) ?? s.landmarkHint,
    }));
  }

  attachJunctionAndImageryMetadata(
    junctions: ReadonlyArray<{
      control_type: "traffic_signals" | "stop" | "give_way" | "roundabout" | "highway_exit" | "marked_crossing";
      lon: number;
      lat: number;
      turn_lanes?: string | null;
      destination?: string | null;
    }>,
    imageryLocations: ReadonlyArray<{
      lon: number;
      lat: number;
      imagery: {
        source: string;
        license: string;
        attribution: string;
        capture_date: string;
        distance_m: number;
        local_file: string;
        sha256?: string;
        direction_matched?: boolean;
        heading_deg?: number | null;
      } | null;
    }>,
  ): void {
    this.steps = this.steps.map((s) => {
      if (s.kind === "arrive") return s;
      const [mLon, mLat] = s.maneuverPoint;
      let bestCtrl: TurnStep["trafficControl"] = null;
      let bestLanes: string | null = s.turnLanes ?? null;
      let bestDest: string | null = s.destinationSign ?? null;
      let bestCtrlDist = 110;
      for (const j of junctions) {
        const d = geodesicDistanceM(mLon, mLat, j.lon, j.lat);
        if (d <= bestCtrlDist) {
          bestCtrlDist = d;
          bestCtrl = j.control_type;
          if (j.turn_lanes) bestLanes = j.turn_lanes;
          if (j.destination) bestDest = j.destination;
        }
      }
      let bestPhoto: TurnStep["verifiedPhoto"] = null;
      let bestPhotoDist = 250;
      for (const loc of imageryLocations) {
        if (!loc.imagery?.direction_matched || !loc.imagery.sha256 || !/^[a-f0-9]{64}$/i.test(loc.imagery.sha256) || !/^(?:CC BY(?:-SA)?(?: [234]\.0)?|CC0(?: 1\.0)?|Public Domain|PD)$/i.test(loc.imagery.license) || !loc.imagery.attribution || !loc.imagery.capture_date || !/^[a-zA-Z0-9_.-]+\.(?:jpe?g|png)$/i.test(loc.imagery.local_file)) continue;
        const heading = loc.imagery.heading_deg;
        if (typeof heading !== "number" || !Number.isFinite(heading) || Math.abs(((heading - s.junctionGeometry.inBearingDeg + 540) % 360) - 180) > 35) continue;
        const d = geodesicDistanceM(mLon, mLat, loc.lon, loc.lat);
        if (d <= bestPhotoDist) {
          bestPhotoDist = d;
          bestPhoto = {
            url: `/api/v1/offline-imagery/file/${encodeURIComponent(loc.imagery.local_file)}`,
            source: loc.imagery.source,
            license: loc.imagery.license,
            attribution: loc.imagery.attribution,
            captureDate: loc.imagery.capture_date,
            distanceM: Math.round(d),
            sha256: loc.imagery.sha256,
          };
        }
      }
      return {
        ...s,
        trafficControl: bestCtrl ?? s.trafficControl ?? null,
        turnLanes: bestLanes,
        destinationSign: bestDest,
        verifiedPhoto: bestPhoto,
      };
    });
  }

  getState(): NavigationSessionState {
    return this.sessionState;
  }

  setExternalState(state: NavigationSessionState): void {
    this.sessionState = state;
  }

  pause(): void {
    this.sessionState = "PAUSED";
  }

  resume(): void {
    if (this.sessionState === "PAUSED") {
      this.sessionState = this.lastValidPos ? "NAVIGATING" : "WAITING_FOR_LOCATION";
    }
  }

  /**
   * User manually confirms passing an advisory landmark.
   * Safety contract: NEVER fakes GPS movement or advances active route progress.
   */
  confirmLandmarkPassed(stepId: string, nowMs = Date.now()): TurnStep | null {
    const idx = this.steps.findIndex((s) => s.id === stepId);
    if (idx < 0) return null;
    this.steps[idx] = { ...this.steps[idx], manualLandmarkConfirmedAtMs: nowMs };
    return this.steps[idx];
  }

  updateRoute(edges: OfflineEdge[], options: BuildTurnStepsOptions = {}): void {
    this.edges = edges;
    this.edgeCumDists = edges.map((e) => computeEdgeCumLengths(e.coords));
    this.routeRevision = options.routeRevision ?? this.routeRevision + 1;
    this.steps = buildTurnSteps(edges, { ...options, routeRevision: this.routeRevision });
    this.totalRouteDistM = edges.reduce((acc, e) => acc + e.lengthM, 0);
    this.sessionState = "ROUTE_READY";
    this.currentEdgeIdx = 0;
    this.currentStepIdx = 0;
    this.completedStepIds = [];
    this.offRouteStreak = 0;
    this.lastValidPos = null;
    this.lastFixTimestampMs = null;
    this.lastEdgeT = 0;
    this.smoothedSpeedMps = null;
    this.initialBriefingSpoken = false;
    this.spokenKeys.clear();
  }

  snapshotWaitingForLocation(): NavigationProgress | null {
    if (this.steps.length === 0) return null;
    this.sessionState = "WAITING_FOR_LOCATION";
    const activeStep = this.steps[0];
    const nextStep = this.steps.length > 1 ? this.steps[1] : null;
    const totalEta = Math.round(this.edges.reduce((acc, e) => acc + e.travelSec, 0));
    return {
      sessionState: "WAITING_FOR_LOCATION",
      routeRevision: this.routeRevision,
      activeStep,
      nextStep,
      completedStepIds: [],
      activeStepIndex: 0,
      originalDistanceM: Math.round(this.totalRouteDistM),
      distanceTravelledM: 0,
      distanceToTurnM: activeStep.distanceM,
      remainingDistanceM: Math.round(this.totalRouteDistM),
      remainingEtaSec: totalEta,
      estimatedArrivalTimeMs: Date.now() + totalEta * 1000,
      trafficAvailability: "Estimated arrival time — live traffic unavailable",
      observedSpeedMps: null,
      accuracyM: null,
      lastValidFixTimestampMs: null,
      currentEdgeIndex: 0,
      lastEdgeT: 0,
      crossTrackErrorM: 0,
      offRoute: false,
      arrived: false,
      locationValid: false,
      announcement: null,
      announcementPhase: "none",
    };
  }

  updatePosition(
    pos: {
      lon: number;
      lat: number;
      accuracyM?: number;
      headingDeg?: number | null;
      speedMps?: number | null;
      timestampMs?: number;
      locationValid?: boolean;
      degraded?: boolean;
    },
    voiceEnabled = false,
  ): NavigationProgress | null {
    if (this.edges.length === 0 || this.steps.length === 0) return null;
    if (this.sessionState === "PAUSED" || this.sessionState === "STOPPED") {
      return null;
    }

    if (pos.locationValid === false) {
      return this.snapshotWaitingForLocation();
    }

    if (pos.degraded) {
      this.sessionState = "LOCATION_DEGRADED";
    }

    if (this.sessionState === "ARRIVED") {
      const last = this.steps[this.steps.length - 1];
      return {
        sessionState: "ARRIVED",
        routeRevision: this.routeRevision,
        activeStep: last,
        nextStep: null,
        completedStepIds: [...this.completedStepIds],
        activeStepIndex: last.index,
        distanceTravelledM: Math.round(this.totalRouteDistM),
        distanceToTurnM: 0,
        remainingDistanceM: 0,
        remainingEtaSec: 0,
        crossTrackErrorM: 0,
        offRoute: false,
        arrived: true,
        locationValid: true,
        announcement: null,
        announcementPhase: "none",
      };
    }

    const p: [number, number] = [pos.lon, pos.lat];
    const hasExplicitClock = typeof pos.timestampMs === "number" && Number.isFinite(pos.timestampMs);
    const nowMs = hasExplicitClock ? pos.timestampMs! : Date.now();
    const accuracy = pos.accuracyM ?? 15;
    const speed = pos.speedMps ?? 0;
    const gpsDispFromPrevM = this.lastValidPos
      ? geodesicDistanceM(this.lastValidPos[0], this.lastValidPos[1], p[0], p[1])
      : 0;
    const dtSec =
      hasExplicitClock && this.lastFixTimestampMs !== null
        ? Math.max(0.5, Math.min(180, (nowMs - this.lastFixTimestampMs) / 1000))
        : Math.max(3.0, gpsDispFromPrevM / Math.max(8, speed || 14));
    const stationary =
      this.lastValidPos !== null &&
      speed < 1.0 &&
      gpsDispFromPrevM < 4.0;

    // V51-012: Evidence-based kinematic & topological search envelope replacing arbitrary fixed edge counts.
    // Allows fast progression along short urban edges at highway speed while preventing silent loop/crossing skips.
    const startSearch = this.lastValidPos === null ? 0 : Math.max(0, this.currentEdgeIdx);
    let endSearch = this.edges.length - 1;
    if (this.lastValidPos !== null) {
      const curEdgeObj = this.edges[this.currentEdgeIdx];
      const maxSpeedMps = Math.max(speed, (curEdgeObj?.speedKmh ?? 60) / 3.6, 26);
      const maxPlausibleAdvanceM = hasExplicitClock
        ? maxSpeedMps * dtSec * 2.5 + accuracy * 2.5 + 350
        : Math.max(900, gpsDispFromPrevM * 2.6 + accuracy * 2.5 + 350);
      let accEnvelopeM = curEdgeObj ? curEdgeObj.lengthM * (1 - this.lastEdgeT) : 0;
      endSearch = this.currentEdgeIdx;
      while (endSearch + 1 < this.edges.length && accEnvelopeM <= maxPlausibleAdvanceM) {
        endSearch += 1;
        accEnvelopeM += this.edges[endSearch].lengthM;
      }
    }

    interface EdgeMatchCand {
      edgeIdx: number;
      score: number;
      distM: number;
      geomFrac: number;
      roadOffsetFromCurM: number;
    }

    const candidates: EdgeMatchCand[] = [];
    let cumAlongSearchM = -(this.edges[startSearch]?.lengthM ?? 0) * this.lastEdgeT;

    for (let i = startSearch; i <= endSearch; i++) {
      const edge = this.edges[i];
      const coords = edge.coords;
      const cum = this.edgeCumDists[i] ?? computeEdgeCumLengths(coords);
      const geomTotalM = Math.max(1e-6, cum[cum.length - 1] ?? edge.lengthM);

      let localBestScore = Infinity;
      let localBestDist = Infinity;
      let localBestFrac = 0;

      for (let j = 0; j < coords.length - 1; j++) {
        const res = pointToSegmentDistanceM(p, coords[j], coords[j + 1]);
        const segLen = Math.max(0, cum[j + 1] - cum[j]);
        // V51-013: True cumulative geodesic arc-length fraction (never raw coordinate-index count!)
        const alongGeomM = cum[j] + res.t * segLen;
        const geomFrac = Math.max(0, Math.min(1, alongGeomM / geomTotalM));

        let score = res.distanceM;
        if (pos.headingDeg !== undefined && pos.headingDeg !== null && speed >= 1.5) {
          const segBearing = computeBearingDeg(coords[j], coords[j + 1]);
          const headingDiff = Math.abs(normalizeDeltaDeg(pos.headingDeg - segBearing));
          if (headingDiff > 75) score += 95;
          else score += headingDiff * 0.45;
        }
        if (score < localBestScore) {
          localBestScore = score;
          localBestDist = res.distanceM;
          localBestFrac = geomFrac;
        }
      }

      const edgeTravelFromStartM =
        i === startSearch
          ? Math.max(0, edge.lengthM * (localBestFrac - this.lastEdgeT))
          : cumAlongSearchM + edge.lengthM * localBestFrac;

      // Penalize implausible jumps over intermediate loop/parallel turns when displacement doesn't support traversed road length
      const candStepIdx = this.steps.findIndex(
        (s) => s.kind !== "arrive" && i >= s.startEdgeIndex && i <= s.endEdgeIndex,
      );
      if (this.lastValidPos !== null && candStepIdx > this.currentStepIdx + 1) {
        const gpsDispM = geodesicDistanceM(this.lastValidPos[0], this.lastValidPos[1], p[0], p[1]);
        if (edgeTravelFromStartM > Math.max(300, gpsDispM * 2.2) && dtSec < 15) {
          localBestScore += 220;
        } else {
          localBestScore += (candStepIdx - this.currentStepIdx) * 8;
        }
      }

      candidates.push({
        edgeIdx: i,
        score: localBestScore,
        distM: localBestDist,
        geomFrac: localBestFrac,
        roadOffsetFromCurM: edgeTravelFromStartM,
      });
      cumAlongSearchM += edge.lengthM;
    }

    candidates.sort((a, b) => a.score - b.score);
    const best = candidates[0] ?? { edgeIdx: startSearch, score: Infinity, distM: Infinity, geomFrac: 0, roadOffsetFromCurM: 0 };
    let bestEdgeIdx = best.edgeIdx;
    const bestDistM = best.distM;
    let bestT = best.geomFrac;

    // Never allow noisy GPS jitter to pull progression backward on same edge
    if (this.lastValidPos !== null && bestEdgeIdx === this.currentEdgeIdx && bestT < this.lastEdgeT && speed < 1.5) {
      bestT = this.lastEdgeT;
    }

    const thresholdM = Math.max(65, Math.min(200, 55 + accuracy));
    let skippedTurnAmbiguous = false;
    const candidateStepIdxRaw = this.steps.findIndex(
      (s) => s.kind !== "arrive" && bestEdgeIdx >= s.startEdgeIndex && bestEdgeIdx <= s.endEdgeIndex,
    );
    if (
      this.lastValidPos !== null &&
      candidateStepIdxRaw > this.currentStepIdx + 1 &&
      bestDistM <= thresholdM &&
      !pos.degraded
    ) {
      // Only block genuinely impossible teleporting skips across distant route loops:
      // compare actual implied road speed AND straight-line displacement ratio rather than penalizing normal driving across short intersections.
      const impliedRoadSpeedMps = best.roadOffsetFromCurM / Math.max(0.5, dtSec);
      const loopShortcutJump =
        best.roadOffsetFromCurM > 800 &&
        gpsDispFromPrevM > 0 &&
        best.roadOffsetFromCurM > gpsDispFromPrevM * 3.5;
      if (impliedRoadSpeedMps > 55 || loopShortcutJump) {
        skippedTurnAmbiguous = true;
        bestEdgeIdx = this.currentEdgeIdx;
        bestT = this.lastEdgeT;
      }
    }

    if (bestDistM <= thresholdM && bestEdgeIdx >= this.currentEdgeIdx && !skippedTurnAmbiguous) {
      this.currentEdgeIdx = bestEdgeIdx;
      this.lastEdgeT = bestT;
      this.offRouteStreak = 0;
    } else if (bestDistM > thresholdM) {
      if (accuracy <= 140) {
        this.offRouteStreak += 1;
      }
    }
    this.lastValidPos = p;
    this.lastFixTimestampMs = nowMs;

    const candidateStepIdx = this.steps.findIndex(
      (s) => s.kind !== "arrive" && this.currentEdgeIdx >= s.startEdgeIndex && this.currentEdgeIdx <= s.endEdgeIndex,
    );
    if (candidateStepIdx > this.currentStepIdx && !pos.degraded && bestDistM <= thresholdM && !skippedTurnAmbiguous) {
      for (let k = this.currentStepIdx; k < candidateStepIdx; k++) {
        const sid = this.steps[k].id;
        if (!this.completedStepIds.includes(sid)) {
          this.completedStepIds.push(sid);
          this.steps[k] = { ...this.steps[k], announcementState: "post_turn" };
        }
      }
      this.currentStepIdx = candidateStepIdx;
    }

    const activeStep = this.steps[this.currentStepIdx];
    const nextStep =
      this.currentStepIdx + 1 < this.steps.length ? this.steps[this.currentStepIdx + 1] : null;

    const curEdge = this.edges[this.currentEdgeIdx];
    let distToTurn = curEdge.lengthM * (1 - this.lastEdgeT);
    for (let eIdx = this.currentEdgeIdx + 1; eIdx <= activeStep.endEdgeIndex; eIdx++) {
      distToTurn += this.edges[eIdx].lengthM;
    }

    let remDist = curEdge.lengthM * (1 - this.lastEdgeT);
    let remEta = curEdge.travelSec * (1 - this.lastEdgeT);
    for (let eIdx = this.currentEdgeIdx + 1; eIdx < this.edges.length; eIdx++) {
      remDist += this.edges[eIdx].lengthM;
      remEta += this.edges[eIdx].travelSec;
    }
    // Smooth plausible moving speed (>1.5 m/s and <= 36 m/s) for mild bounded ETA calibration without ever relying on 0/noisy instantaneous speed alone
    if (typeof pos.speedMps === "number" && Number.isFinite(pos.speedMps) && pos.speedMps >= 1.5 && pos.speedMps <= 36) {
      this.smoothedSpeedMps =
        this.smoothedSpeedMps === null ? pos.speedMps : this.smoothedSpeedMps * 0.72 + pos.speedMps * 0.28;
    }
    if (this.smoothedSpeedMps !== null && remEta > 60) {
      const modelSpeed = remDist / Math.max(1, remEta);
      const paceRatio = Math.max(0.75, Math.min(1.35, modelSpeed / Math.max(4, this.smoothedSpeedMps)));
      remEta = remEta * 0.75 + (remEta * paceRatio) * 0.25;
    }
    const travelledM = Math.max(0, this.totalRouteDistM - remDist);

    const offRoute = this.offRouteStreak >= 2 && !pos.degraded;
    const destPt = this.steps[this.steps.length - 1].maneuverPoint;
    const onFinalStep = this.currentEdgeIdx >= Math.max(0, this.edges.length - 2);
    const distRemainingFinalEdgeM =
      this.currentEdgeIdx === this.edges.length - 1 ? curEdge.lengthM * (1 - this.lastEdgeT) : Infinity;
    const arrived =
      !pos.degraded &&
      !skippedTurnAmbiguous &&
      accuracy <= 100 &&
      onFinalStep &&
      (geodesicDistanceM(pos.lon, pos.lat, destPt[0], destPt[1]) <= 60 || distRemainingFinalEdgeM <= 60);

    if (arrived) {
      for (let k = this.currentStepIdx; k < this.steps.length - 1; k++) {
        const sid = this.steps[k].id;
        if (!this.completedStepIds.includes(sid)) {
          this.completedStepIds.push(sid);
        }
      }
      this.currentStepIdx = this.steps.length - 1;
      this.sessionState = "ARRIVED";
    } else if (pos.degraded || skippedTurnAmbiguous) {
      this.sessionState = "LOCATION_DEGRADED";
    } else if (offRoute) {
      this.sessionState = "OFF_ROUTE";
    } else if (distToTurn <= 45) {
      this.sessionState = "EXECUTING_MANEUVER";
    } else if (distToTurn <= Math.max(300, speed * 25)) {
      this.sessionState = "APPROACHING_MANEUVER";
    } else {
      this.sessionState = "NAVIGATING";
    }

    // Speed-adaptive announcement scheduler with stationary jitter suppression
    let announcement: string | null = null;
    let announcementPhase: AnnouncementPhase = "none";

    if (arrived) {
      const arrivalKey = `arrive:${this.routeRevision}`;
      if (!this.spokenKeys.has(arrivalKey)) {
        this.spokenKeys.add(arrivalKey);
        announcement = "You have arrived at your destination corridor.";
        announcementPhase = "immediate";
        if (voiceEnabled) speakInstructionSafe(announcement);
      }
    } else if (offRoute) {
      announcement = "Off route detected. Recalculating local corridor.";
      announcementPhase = "immediate";
    } else if (!this.initialBriefingSpoken && !pos.degraded) {
      this.initialBriefingSpoken = true;
      const kmStr = remDist >= 1000 ? `${(remDist / 1000).toFixed(1)} kilometres` : `${Math.round(remDist)} metres`;
      announcement = `${activeStep.instruction}. Continue for ${kmStr}.`;
      announcementPhase = "initial";
      activeStep.announcementState = "initial";
      if (voiceEnabled) speakInstructionSafe(announcement);
    } else if (nextStep && !stationary && !pos.degraded) {
      // Adaptive lead distances scaled smoothly by speed (fallback ~13.9 m/s = 50 km/h when speed unavailable)
      const effSpeed = speed >= 2 ? speed : 13.9;
      const immediateThreshold = Math.max(35, Math.min(60, effSpeed * 3));
      const approachingThreshold = Math.max(250, Math.min(800, effSpeed * 22));
      const earlyThreshold = nextStep.distanceFromOriginM >= 1500 ? Math.max(1000, Math.min(2500, effSpeed * 65)) : 0;

      const phase: AnnouncementPhase =
        distToTurn <= immediateThreshold
          ? "immediate"
          : distToTurn <= approachingThreshold
            ? "approaching"
            : earlyThreshold > 0 && distToTurn <= earlyThreshold
              ? "early"
              : "none";

      if (phase !== "none") {
        const key = `${this.routeRevision}:${nextStep.index}:${phase}`;
        if (!this.spokenKeys.has(key)) {
          this.spokenKeys.add(key);
          announcementPhase = phase;
          const roundedM = distToTurn >= 1000 ? `${(distToTurn / 1000).toFixed(1)} km` : `${Math.max(20, Math.round(distToTurn / 10) * 10)} metres`;
          const landmarkPrefix =
            nextStep.landmarkHint && phase !== "early"
              ? `After passing ${nextStep.landmarkHint.name}, `
              : "";
          if (phase === "immediate") {
            announcement = `${landmarkPrefix}${nextStep.instruction}`;
          } else {
            announcement = `In ${roundedM}, ${landmarkPrefix.toLowerCase()}${nextStep.instruction.charAt(0).toLowerCase()}${nextStep.instruction.slice(1)}`;
          }
          nextStep.announcementState = phase;
          if (voiceEnabled) speakInstructionSafe(announcement);
        }
      }
    }

    return {
      sessionState: this.sessionState,
      routeRevision: this.routeRevision,
      activeStep: arrived ? this.steps[this.steps.length - 1] : activeStep,
      nextStep: arrived ? null : nextStep,
      completedStepIds: [...this.completedStepIds],
      activeStepIndex: arrived ? this.steps.length - 1 : this.currentStepIdx,
      originalDistanceM: Math.round(this.totalRouteDistM),
      distanceTravelledM: Math.round(travelledM),
      distanceToTurnM: arrived ? 0 : Math.round(distToTurn),
      remainingDistanceM: arrived ? 0 : Math.round(remDist),
      remainingEtaSec: arrived ? 0 : Math.round(remEta),
      estimatedArrivalTimeMs: nowMs + (arrived ? 0 : Math.round(remEta) * 1000),
      trafficAvailability: "Estimated arrival time — live traffic unavailable",
      observedSpeedMps: typeof pos.speedMps === "number" && Number.isFinite(pos.speedMps) ? Math.round(pos.speedMps * 10) / 10 : null,
      accuracyM: Math.round(accuracy * 10) / 10,
      lastValidFixTimestampMs: this.lastFixTimestampMs,
      currentEdgeIndex: this.currentEdgeIdx,
      lastEdgeT: this.lastEdgeT,
      crossTrackErrorM: Math.round(bestDistM),
      offRoute,
      arrived,
      locationValid: true,
      announcement,
      announcementPhase,
    };
  }
}

export function speakInstructionSafe(text: string, lang = "en-IN"): boolean {
  return speakManeuverPriority(text, lang);
}
