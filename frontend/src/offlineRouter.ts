/**
 * Offline Pure-TypeScript Multi-Mode Admissible A* Routing Engine.
 *
 * Parity contract with backend `backend/ner/routing_engine.py`:
 * - Supports 6 modes: fastest, shortest, risk_weighted, essential_commodity, emergency, vehicle_restricted
 * - Enforces blockages, single-lane half-speed, local field report overrides,
 *   vehicle weight/height/HGV restrictions, and OSM turn restrictions (no_* / only_*)
 * - Never fabricates safety guarantees; tracks unknown-risk edge counts explicitly.
 */

export type RoutingMode =
  | "fastest"
  | "shortest"
  | "risk_weighted"
  | "essential_commodity"
  | "emergency"
  | "vehicle_restricted";

export type RiskAversion = "low" | "balanced" | "maximum_safety";

export const AVERSION_ALPHA: Record<RiskAversion, number> = {
  low: 1.0,
  balanced: 4.0,
  maximum_safety: 12.0,
};

export const OFFLINE_UNKNOWN_PENALTY = 0.6;
export const MAX_SPEED_MPS = 130 / 3.6;
const EARTH_RADIUS_M = 6_371_000;

export type PackedNode = [number, number, number]; // [id, lon, lat]

export type PackedEdge = [
  number, // 0: id
  number, // 1: u
  number, // 2: v
  number, // 3: length_m
  number, // 4: speed_kmh
  number | null, // 5: slope_deg
  number | null, // 6: risk_score
  number | null, // 7: flood_risk
  boolean, // 8: blocked
  boolean, // 9: single_lane
  boolean, // 10: oneway
  boolean, // 11: hgv_allowed
  number | null, // 12: maxweight_t
  number | null, // 13: maxheight_m
  number | null, // 14: osm_way_id
  string | null, // 15: name
  string | null, // 16: highway_ref
  string, // 17: physical_key
  [number, number][] | null, // 18: optional intermediate curve coords
  number[]?, // 19: optional full osm_ways list
  string?, // 20: optional highway_type
  boolean?, // 21: optional bridge flag
  boolean?, // 22: optional tunnel flag
];

export type PackedTurnRestriction =
  | [number, number, number, string]
  | [number, number, number, string, string, number[], string];

export interface OfflineGraphPack {
  version: string;
  region: string;
  generation: number;
  revision: number;
  bounds: [number, number, number, number];
  generated_at: string;
  valid_until: string;
  sha256: string;
  node_count: number;
  edge_count: number;
  nodes: PackedNode[];
  edges: PackedEdge[];
  turn_restrictions: PackedTurnRestriction[];
}

export interface OfflineEdge {
  id: number;
  u: number;
  v: number;
  lengthM: number;
  speedKmh: number;
  travelSec: number;
  slopeDeg: number | null;
  risk: number | null;
  floodRisk: number | null;
  blocked: boolean;
  singleLane: boolean;
  hgvAllowed: boolean;
  maxWeightT: number | null;
  maxHeightM: number | null;
  osmWayId: number | null;
  osmWayIds: number[];
  name: string | null;
  highwayRef: string | null;
  physicalKey: string;
  coords: [number, number][];
  highwayType?: string;
  bridge?: boolean;
  tunnel?: boolean;
  oneway?: boolean;
  junctionBearingsDeg?: number[];
}

export interface OfflineGraphIndex {
  pack: OfflineGraphPack;
  nodeCoords: Map<number, [number, number]>;
  adjacency: Map<number, OfflineEdge[]>;
  inDegreeNodes: Set<number>;
  edgesById: Map<number, OfflineEdge>;
  noTurns: Map<string, Set<number>>;
  onlyTurns: Map<string, Set<number>>;
  noTurnsHgv: Map<string, Set<number>>;
  onlyTurnsHgv: Map<string, Set<number>>;
  wayNoTurns: Map<string, Set<number>>;
  wayOnlyTurns: Map<string, Set<number>>;
  wayNoTurnsHgv: Map<string, Set<number>>;
  wayOnlyTurnsHgv: Map<string, Set<number>>;
  restrictedVias: Set<number>;
  restrictedWayPrefixes: Set<string>;
}

export interface OfflineRouteRequest {
  origin: { lon: number; lat: number };
  destination: { lon: number; lat: number };
  mode: RoutingMode;
  riskAversion: RiskAversion;
  vehicleWeightT?: number | null;
  vehicleHeightM?: number | null;
  requireHgv?: boolean;
  localBlockedKeys?: Set<string>;
  localSingleLaneKeys?: Set<string>;
}

export interface OfflineRouteSummary {
  edges: OfflineEdge[];
  coordinates: [number, number][];
  distanceM: number;
  etaSec: number;
  weightedCost: number;
  unknownRiskEdges: number;
  maxKnownRisk: number | null;
}

export interface OfflineRouteResult {
  revision: number;
  region: string;
  mode: RoutingMode;
  fastest: OfflineRouteSummary;
  detour: OfflineRouteSummary;
  avoidedEdges: OfflineEdge[];
  identical: boolean;
  latencyMs: number;
  snappedOrigin: { lon: number; lat: number };
  snappedDestination: { lon: number; lat: number };
  explanation: string;
  offlineMode: true;
  validUntil: string;
  safetyDisclaimer: string;
}

export function geodesicDistanceM(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function buildOfflineGraphIndex(pack: OfflineGraphPack): OfflineGraphIndex {
  const nodeCoords = new Map<number, [number, number]>();
  for (const [id, lon, lat] of pack.nodes) {
    nodeCoords.set(id, [lon, lat]);
  }
  const adjacency = new Map<number, OfflineEdge[]>();
  const inDegreeNodes = new Set<number>();
  const edgesById = new Map<number, OfflineEdge>();

  for (const row of pack.edges) {
    const [
      id, u, v, lengthM, speedKmh, slopeDeg, risk, floodRisk,
      blocked, singleLane, onewayFlag, hgvAllowed, maxWeightT, maxHeightM,
      osmWayId, name, highwayRef, physicalKey, midCoords, osmWayList,
      highwayType, bridgeFlag, tunnelFlag,
    ] = row;
    const pU = nodeCoords.get(u);
    const pV = nodeCoords.get(v);
    if (!pU || !pV || !Number.isFinite(lengthM) || lengthM <= 0 || !Number.isFinite(speedKmh) || speedKmh <= 0) {
      continue;
    }
    const effSpeed = singleLane ? speedKmh / 2 : speedKmh;
    const coords: [number, number][] =
      midCoords && midCoords.length > 0 ? [pU, ...midCoords, pV] : [pU, pV];
    const osmWayIds = Array.isArray(osmWayList)
      ? osmWayList.map((w) => Math.trunc(w))
      : osmWayId !== null && osmWayId !== undefined
        ? [Math.trunc(osmWayId)]
        : [];
    const edge: OfflineEdge = {
      id,
      u,
      v,
      lengthM,
      speedKmh: effSpeed,
      travelSec: (lengthM * 3.6) / effSpeed,
      slopeDeg,
      risk,
      floodRisk,
      blocked,
      singleLane,
      hgvAllowed,
      maxWeightT,
      maxHeightM,
      osmWayId,
      osmWayIds,
      name,
      highwayRef,
      physicalKey,
      coords,
      highwayType: highwayType ?? "tertiary",
      bridge: Boolean(bridgeFlag),
      tunnel: Boolean(tunnelFlag),
      oneway: Boolean(onewayFlag),
    };
    edgesById.set(id, edge);
    if (!blocked) {
      let out = adjacency.get(u);
      if (!out) {
        out = [];
        adjacency.set(u, out);
      }
      out.push(edge);
      inDegreeNodes.add(v);
    }
  }

  const noTurns = new Map<string, Set<number>>();
  const onlyTurns = new Map<string, Set<number>>();
  const noTurnsHgv = new Map<string, Set<number>>();
  const onlyTurnsHgv = new Map<string, Set<number>>();
  const wayNoTurns = new Map<string, Set<number>>();
  const wayOnlyTurns = new Map<string, Set<number>>();
  const wayNoTurnsHgv = new Map<string, Set<number>>();
  const wayOnlyTurnsHgv = new Map<string, Set<number>>();
  const restrictedVias = new Set<number>();
  const restrictedWayPrefixes = new Set<string>();

  const addSet = (targetMap: Map<string, Set<number>>, key: string, val: number) => {
    let s = targetMap.get(key);
    if (!s) {
      s = new Set();
      targetMap.set(key, s);
    }
    s.add(val);
  };

  for (const rawTurn of pack.turn_restrictions) {
    const fromWay = rawTurn[0];
    const viaNode = rawTurn[1];
    const toWay = rawTurn[2];
    const rtype = rawTurn[3];
    const viaKind = rawTurn.length >= 5 && rawTurn[4] ? String(rawTurn[4]) : "node";
    const viaWays = rawTurn.length >= 6 && Array.isArray(rawTurn[5]) ? rawTurn[5].map((w) => Math.trunc(w)) : [];
    const vehicle = rawTurn.length >= 7 && rawTurn[6] ? String(rawTurn[6]) : "all";
    const isNo = rtype.startsWith("no_");
    const isOnly = rtype.startsWith("only_");
    if (!isNo && !isOnly) continue;

    if (viaKind === "way" && viaWays.length > 0) {
      const seq = [fromWay, ...viaWays];
      for (let i = 1; i <= seq.length; i++) {
        restrictedWayPrefixes.add(seq.slice(0, i).join(","));
      }
      const key = seq.join(",");
      if (vehicle === "hgv") {
        addSet(isNo ? wayNoTurnsHgv : wayOnlyTurnsHgv, key, toWay);
      } else {
        addSet(isNo ? wayNoTurns : wayOnlyTurns, key, toWay);
      }
    } else {
      restrictedVias.add(viaNode);
      const k = `${fromWay}:${viaNode}`;
      if (vehicle === "hgv") {
        addSet(isNo ? noTurnsHgv : onlyTurnsHgv, k, toWay);
      } else {
        addSet(isNo ? noTurns : onlyTurns, k, toWay);
      }
    }
  }

  return {
    pack,
    nodeCoords,
    adjacency,
    inDegreeNodes,
    edgesById,
    noTurns,
    onlyTurns,
    noTurnsHgv,
    onlyTurnsHgv,
    wayNoTurns,
    wayOnlyTurns,
    wayNoTurnsHgv,
    wayOnlyTurnsHgv,
    restrictedVias,
    restrictedWayPrefixes,
  };
}

class MinHeap<T> {
  private items: { f: number; val: T }[] = [];

  get size(): number {
    return this.items.length;
  }

  push(f: number, val: T): void {
    const node = { f, val };
    this.items.push(node);
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[parent].f <= this.items[idx].f) break;
      [this.items[parent], this.items[idx]] = [this.items[idx], this.items[parent]];
      idx = parent;
    }
  }

  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0].val;
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let idx = 0;
      const len = this.items.length;
      while (true) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < len && this.items[left].f < this.items[smallest].f) smallest = left;
        if (right < len && this.items[right].f < this.items[smallest].f) smallest = right;
        if (smallest === idx) break;
        [this.items[idx], this.items[smallest]] = [this.items[smallest], this.items[idx]];
        idx = smallest;
      }
    }
    return top;
  }
}

export function edgeAllowed(
  edge: OfflineEdge,
  req: OfflineRouteRequest,
): boolean {
  if (edge.blocked) return false;
  if (req.localBlockedKeys?.has(edge.physicalKey)) return false;
  if (req.requireHgv && !edge.hgvAllowed) return false;
  if (req.mode === "vehicle_restricted" || req.mode === "essential_commodity") {
    if (!edge.hgvAllowed) return false;
  }
  if (req.vehicleWeightT != null && edge.maxWeightT != null && req.vehicleWeightT > edge.maxWeightT) {
    return false;
  }
  if (req.vehicleHeightM != null && edge.maxHeightM != null && req.vehicleHeightM > edge.maxHeightM) {
    return false;
  }
  return true;
}

export function computeEdgeCost(
  edge: OfflineEdge,
  alpha: number,
  mode: RoutingMode,
  localSingleLaneKeys?: Set<string>,
): number {
  const travel =
    localSingleLaneKeys?.has(edge.physicalKey) && !edge.singleLane
      ? edge.travelSec * 2
      : edge.travelSec;
  if (mode === "shortest") return edge.lengthM;
  if (mode === "fastest" || alpha === 0) return travel;
  const effRisk = edge.risk !== null ? edge.risk : OFFLINE_UNKNOWN_PENALTY;
  if (mode === "emergency") {
    const unknownAdd = edge.risk === null ? 0.15 : 0;
    return travel * (1 + Math.min(alpha, 2.0) * effRisk ** 2 + unknownAdd);
  }
  return travel * (1 + alpha * effRisk ** 2);
}

export function findNearestNode(
  index: OfflineGraphIndex,
  lon: number,
  lat: number,
  isOrigin: boolean,
  maxRadiusM = 8000,
): number {
  let bestNode = -1;
  let bestDist = Infinity;
  for (const [id, [nLon, nLat]] of index.nodeCoords) {
    if (isOrigin ? !index.adjacency.has(id) : !index.inDegreeNodes.has(id)) continue;
    const d = geodesicDistanceM(lon, lat, nLon, nLat);
    if (d < bestDist) {
      bestDist = d;
      bestNode = id;
    }
  }
  if (bestNode < 0 || bestDist > maxRadiusM) {
    throw new Error(`No routable road vertex within ${Math.round(maxRadiusM / 1000)} km of point`);
  }
  return bestNode;
}

export function astarSearch(
  index: OfflineGraphIndex,
  originNode: number,
  destNode: number,
  alpha: number,
  mode: RoutingMode,
  req: OfflineRouteRequest,
): OfflineEdge[] {
  if (originNode === destNode) {
    throw new Error("Origin and destination snap to the same node");
  }
  const destPos = index.nodeCoords.get(destNode);
  const origPos = index.nodeCoords.get(originNode);
  if (!destPos || !origPos) {
    throw new Error("Origin or destination node missing coordinates");
  }

  const heuristic = (node: number): number => {
    const pos = index.nodeCoords.get(node);
    if (!pos) return 0;
    const d = geodesicDistanceM(pos[0], pos[1], destPos[0], destPos[1]);
    return mode === "shortest" ? d : d / MAX_SPEED_MPS;
  };

  const isHgv =
    Boolean(req.requireHgv) ||
    req.mode === "vehicle_restricted" ||
    req.mode === "essential_commodity";

  const turnAllowed = (prevWays: number[], viaNode: number, nextWays: number[], waySeq: number[]): boolean => {
    if (nextWays.length === 0) return true;
    if (index.restrictedVias.has(viaNode) && prevWays.length > 0) {
      for (const pw of prevWays) {
        const tk = `${pw}:${viaNode}`;
        const onlyBase = index.onlyTurns.get(tk);
        const onlyExtra = isHgv ? index.onlyTurnsHgv.get(tk) : undefined;
        if (onlyBase || onlyExtra) {
          const allowed = nextWays.some((nw) => Boolean(onlyBase?.has(nw) || onlyExtra?.has(nw)));
          if (!allowed) return false;
        }
        const noBase = index.noTurns.get(tk);
        const noExtra = isHgv ? index.noTurnsHgv.get(tk) : undefined;
        if (noBase || noExtra) {
          const allBanned = nextWays.every((nw) => Boolean(noBase?.has(nw) || noExtra?.has(nw)));
          if (allBanned) return false;
        }
      }
    }
    if (waySeq.length > 0 && index.restrictedWayPrefixes.size > 0) {
      const stayingOnVia = waySeq.length >= 2 && nextWays.includes(waySeq[waySeq.length - 1]);
      if (!stayingOnVia) {
        const seqKey = waySeq.join(",");
        const onlyBase = index.wayOnlyTurns.get(seqKey);
        const onlyExtra = isHgv ? index.wayOnlyTurnsHgv.get(seqKey) : undefined;
        if (onlyBase || onlyExtra) {
          const allowed = nextWays.some((nw) => Boolean(onlyBase?.has(nw) || onlyExtra?.has(nw)));
          if (!allowed) return false;
        }
        const noBase = index.wayNoTurns.get(seqKey);
        const noExtra = isHgv ? index.wayNoTurnsHgv.get(seqKey) : undefined;
        if (noBase || noExtra) {
          const allBanned = nextWays.every((nw) => Boolean(noBase?.has(nw) || noExtra?.has(nw)));
          if (allBanned) return false;
        }
      }
    }
    return true;
  };

  const advanceWaySeq = (current: number[], edgeWays: number[]): number[] => {
    if (index.restrictedWayPrefixes.size === 0 || edgeWays.length === 0) return [];
    for (const w of edgeWays) {
      const ext = [...current, w];
      if (index.restrictedWayPrefixes.has(ext.join(","))) return ext;
      if (current.length >= 2 && w === current[current.length - 1]) return current;
      if (index.restrictedWayPrefixes.has(String(w))) return [w];
    }
    return [];
  };

  interface SearchNode {
    node: number;
    prevWays: number[];
    waySeq: number[];
    g: number;
  }

  const stateKey = (n: number, prevWays: number[], waySeq: number[]) => {
    const pwPart = prevWays.length > 0 && index.restrictedVias.has(n) ? prevWays.join("+") : "*";
    const wsPart = waySeq.length > 0 ? waySeq.join(",") : "*";
    return `${n}|${pwPart}|${wsPart}`;
  };

  const startKey = stateKey(originNode, [], []);
  const heap = new MinHeap<SearchNode>();
  const gBest = new Map<string, number>([[startKey, 0]]);
  const parent = new Map<string, { prevKey: string; edge: OfflineEdge }>();

  heap.push(heuristic(originNode), { node: originNode, prevWays: [], waySeq: [], g: 0 });

  while (heap.size > 0) {
    const cur = heap.pop()!;
    const cKey = stateKey(cur.node, cur.prevWays, cur.waySeq);
    if (cur.g > (gBest.get(cKey) ?? Infinity)) continue;
    if (cur.node === destNode) {
      const path: OfflineEdge[] = [];
      let walkKey: string | undefined = cKey;
      while (walkKey) {
        const link = parent.get(walkKey);
        if (!link) break;
        path.push(link.edge);
        walkKey = link.prevKey;
      }
      path.reverse();
      return path;
    }

    const outgoing = index.adjacency.get(cur.node);
    if (!outgoing) continue;

    for (const edge of outgoing) {
      if (!edgeAllowed(edge, req)) continue;
      if (!turnAllowed(cur.prevWays, cur.node, edge.osmWayIds, cur.waySeq)) continue;

      const ng = cur.g + computeEdgeCost(edge, alpha, mode, req.localSingleLaneKeys);
      const nextWays = index.restrictedVias.has(edge.v) ? edge.osmWayIds : [];
      const nextSeq = advanceWaySeq(cur.waySeq, edge.osmWayIds);
      const nKey = stateKey(edge.v, nextWays, nextSeq);
      if (ng < (gBest.get(nKey) ?? Infinity)) {
        gBest.set(nKey, ng);
        parent.set(nKey, { prevKey: cKey, edge });
        heap.push(ng + heuristic(edge.v), { node: edge.v, prevWays: nextWays, waySeq: nextSeq, g: ng });
      }
    }
  }
  throw new Error("No passable route connects these points in offline road graph");
}

function summarizeRoute(
  edges: OfflineEdge[],
  alpha: number,
  mode: RoutingMode,
  localSingleLaneKeys?: Set<string>,
): OfflineRouteSummary {
  const coordinates: [number, number][] = [];
  let distanceM = 0;
  let etaSec = 0;
  let weightedCost = 0;
  let unknownRiskEdges = 0;
  let maxKnownRisk: number | null = null;

  for (const edge of edges) {
    distanceM += edge.lengthM;
    const t =
      localSingleLaneKeys?.has(edge.physicalKey) && !edge.singleLane
        ? edge.travelSec * 2
        : edge.travelSec;
    etaSec += t;
    weightedCost += computeEdgeCost(edge, alpha, mode, localSingleLaneKeys);
    if (edge.risk === null) {
      unknownRiskEdges += 1;
    } else if (maxKnownRisk === null || edge.risk > maxKnownRisk) {
      maxKnownRisk = edge.risk;
    }
    for (const pt of edge.coords) {
      const last = coordinates[coordinates.length - 1];
      if (!last || last[0] !== pt[0] || last[1] !== pt[1]) {
        coordinates.push(pt);
      }
    }
  }

  return {
    edges,
    coordinates,
    distanceM,
    etaSec,
    weightedCost,
    unknownRiskEdges,
    maxKnownRisk,
  };
}

export function computeOfflineRoute(
  index: OfflineGraphIndex,
  req: OfflineRouteRequest,
): OfflineRouteResult {
  const started = performance.now();
  const originNode = findNearestNode(index, req.origin.lon, req.origin.lat, true);
  const destNode = findNearestNode(index, req.destination.lon, req.destination.lat, false);
  const alpha = AVERSION_ALPHA[req.riskAversion];

  const baseMode: RoutingMode = req.mode === "shortest" ? "shortest" : "fastest";
  const fastestEdges = astarSearch(index, originNode, destNode, 0, baseMode, req);
  const detourEdges = astarSearch(index, originNode, destNode, alpha, req.mode, req);

  const fastest = summarizeRoute(fastestEdges, 0, baseMode, req.localSingleLaneKeys);
  const detour = summarizeRoute(detourEdges, alpha, req.mode, req.localSingleLaneKeys);

  const detourKeys = new Set(detourEdges.map((e) => e.physicalKey));
  const avoidedEdges = fastestEdges.filter(
    (e) => !detourKeys.has(e.physicalKey) && e.risk !== null && e.risk >= 0.45,
  );
  const identical =
    fastestEdges.length === detourEdges.length &&
    fastestEdges.every((e, i) => e.id === detourEdges[i].id);

  const deltaMin = Math.max(0, Math.round((detour.etaSec - fastest.etaSec) / 6) / 10);
  const explanation = identical
    ? `Offline mode '${req.mode}': baseline and hazard-weighted A* selected the same ${detourEdges.length}-edge path (${detour.unknownRiskEdges} unscored edges).`
    : `Offline mode '${req.mode}' bypassed ${avoidedEdges.length} elevated-risk segments (+${deltaMin.toFixed(1)} min ETA trade-off).`;

  const origCoord = index.nodeCoords.get(originNode)!;
  const destCoord = index.nodeCoords.get(destNode)!;

  return {
    revision: index.pack.revision,
    region: index.pack.region,
    mode: req.mode,
    fastest,
    detour,
    avoidedEdges,
    identical,
    latencyMs: Math.round((performance.now() - started) * 100) / 100,
    snappedOrigin: { lon: origCoord[0], lat: origCoord[1] },
    snappedDestination: { lon: destCoord[0], lat: destCoord[1] },
    explanation,
    offlineMode: true,
    validUntil: index.pack.valid_until,
    safetyDisclaimer:
      "Risk-informed passable offline route alternative computed on cached regional pack; not a safety guarantee.",
  };
}
