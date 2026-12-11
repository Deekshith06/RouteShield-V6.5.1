import asyncio
import heapq
import itertools
from collections import OrderedDict, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from math import isfinite
from threading import Lock
from time import perf_counter
from typing import Any, NotRequired, TypedDict, cast

import asyncpg
import networkx as nx
import numpy as np
from pyproj import Geod, Transformer
from scipy.spatial import cKDTree
from shapely import from_wkb
from shapely.errors import GEOSException
from shapely.geometry import LineString
from xgboost import XGBClassifier

from .config import HUBS, RISK_ALERT
from .contracts import (
    Aversion,
    DistrictScore,
    Feature,
    FeatureCollection,
    LineGeometry,
    Position,
    RouteLine,
    RouteRequest,
    RouteResponse,
    RoutingMode,
)
from .ml_hazard_model import score, score_9features

Point = tuple[float, float]
GEOD = Geod(ellps="WGS84")
METRIC = Transformer.from_crs("EPSG:4326",
    "+proj=aeqd +lat_0=25 +lon_0=93 +datum=WGS84 +units=m", always_xy=True)
ALPHA = {Aversion.LOW: 1.0, Aversion.BALANCED: 4.0, Aversion.MAXIMUM: 12.0}
UNKNOWN_PENALTY = 0.60
MAX_SPEED_MPS = 130 / 3.6
WEATHER_TTL = timedelta(hours=3)
SNAPSHOT_TTL = timedelta(seconds=120)
SNAP_LIMIT_M = 8000.0


class RouteUnavailable(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class Edge:
    id: int
    u: int
    v: int
    coords: list[Point]
    length: float
    speed: float
    slope: float | None
    saturation: float | None
    risk: float | None
    blocked: bool
    district: str | None
    district_id: str | None
    physical_key: str
    name: str | None
    ref: str | None
    osm_ids: tuple[int, ...] = ()
    elevation_m: float | None = None
    flood_risk: float | None = None
    bridge: bool = False
    tunnel: bool = False
    layer: int = 0
    maxweight_t: float | None = None
    maxheight_m: float | None = None
    hgv_allowed: bool = True
    single_lane: bool = False
    weather_at: datetime | None = None
    highway_type: str = "tertiary"
    oneway: bool = False

    @property
    def travel(self) -> float:
        return self.length * 3.6 / self.speed

    def feature(
        self,
        risk: float | None,
        junction_bearings_deg: list[float] | None = None,
    ) -> Feature:
        props: dict[str, str | int | float | bool | None] = {
            "id": self.id,
            "u": self.u,
            "v": self.v,
            "length_m": round(self.length, 2),
            "speed_kmh": round(self.speed * (2 if self.single_lane else 1), 2),
            "risk": risk,
            "blocked": self.blocked,
            "single_lane": self.single_lane,
            "name": self.name,
            "ref": self.ref,
            "highway_type": self.highway_type,
            "bridge": self.bridge,
            "tunnel": self.tunnel,
            "oneway": self.oneway,
        }
        if junction_bearings_deg:
            props["junction_bearings"] = ",".join(f"{b:.1f}" for b in junction_bearings_deg)
        return Feature(
            geometry=LineGeometry(coordinates=self.coords),
            properties=props,
        )


@dataclass(slots=True)
class Snapshot:
    revision: int
    graph: nx.MultiDiGraph
    positions: dict[int, Point]
    edges: dict[int, Edge]
    nodes: list[int]
    index: cKDTree
    districts: list[DistrictScore]
    as_of: datetime
    valid_until: datetime
    components: dict[int, int]
    condensation: nx.DiGraph
    model_digests: frozenset[str]
    no_turns: dict[tuple[int, int], set[int]] = field(default_factory=dict)
    only_turns: dict[tuple[int, int], set[int]] = field(default_factory=dict)
    restricted_vias: frozenset[int] = field(default_factory=frozenset)
    no_turns_hgv: dict[tuple[int, int], set[int]] = field(default_factory=dict)
    only_turns_hgv: dict[tuple[int, int], set[int]] = field(default_factory=dict)
    way_no_turns: dict[tuple[int, ...], set[int]] = field(default_factory=dict)
    way_only_turns: dict[tuple[int, ...], set[int]] = field(default_factory=dict)
    way_no_turns_hgv: dict[tuple[int, ...], set[int]] = field(default_factory=dict)
    way_only_turns_hgv: dict[tuple[int, ...], set[int]] = field(default_factory=dict)
    restricted_way_prefixes: frozenset[tuple[int, ...]] = field(default_factory=frozenset)
    max_weather_at: datetime | None = None
    scenario_lock: Lock = field(default_factory=Lock, repr=False)
    scenario_values: OrderedDict[tuple[int, str, float], dict[int, float | None]] = field(
        default_factory=OrderedDict, repr=False
    )

    def evaluate_scenario(
        self, model_sha256: str, rain: float, model: Any
    ) -> dict[int, float | None]:
        key = (self.revision, model_sha256, rain)
        with self.scenario_lock:
            cached = self.scenario_values.get(key)
            if cached is not None:
                self.scenario_values.move_to_end(key)
                return cached
        computed = score_edges(model, list(self.edges.values()), rain)
        with self.scenario_lock:
            if key not in self.scenario_values:
                self.scenario_values[key] = computed
                if len(self.scenario_values) > 8:
                    self.scenario_values.popitem(last=False)
            self.scenario_values.move_to_end(key)
            return self.scenario_values[key]

    @property
    def generation(self) -> tuple[int, datetime]:
        return self.revision, self.as_of

    def candidates(self, point: Point, *, origin: bool | None = None) -> list[tuple[float, int]]:
        x, y = METRIC.transform(*point)
        if not (isfinite(x) and isfinite(y)):
            raise RouteUnavailable("Point cannot be projected into the study region")
        # A wide projected search allows local scale distortion. WGS84 enforces the final radius.
        indexes = self.index.query_ball_point((x, y), SNAP_LIMIT_M * 1.04)
        degree = self.graph.out_degree if origin is True else self.graph.in_degree
        results = []
        for index in indexes:
            node = self.nodes[index]
            if origin is not None and degree(node) == 0:
                continue
            distance = GEOD.inv(*point, *self.positions[node])[2]
            if distance <= SNAP_LIMIT_M:
                results.append((distance, node))
        return sorted(results)

    def snap(self, point: Point) -> int:
        candidates = self.candidates(point)
        if not candidates:
            raise RouteUnavailable("No imported routing node within 8 km of the requested point")
        return candidates[0][1]

    @staticmethod
    def endpoint(point: Position | str) -> Point:
        if isinstance(point, str):
            if point not in HUBS:
                raise RouteUnavailable(f"Unknown hub: {point}")
            return HUBS[point]
        return point.lon, point.lat

    def connected_pair(self, start: Point, finish: Point) -> tuple[int, int]:
        if start == finish:
            raise RouteUnavailable("Origin and destination must differ")
        origins = self.candidates(start, origin=True)
        destinations = self.candidates(finish, origin=False)
        if not origins or not destinations:
            raise RouteUnavailable("No passable routing node within 8 km of one of the endpoints")
        # Only the nearest two destinations in each SCC are needed because a
        # route must use two distinct nodes.
        destinations_by_component: dict[int, list[tuple[float, int]]] = defaultdict(list)
        for distance, node in destinations:
            options = destinations_by_component[self.components[node]]
            if len(options) < 2:
                options.append((distance, node))

        preferred: dict[int, list[tuple[float, int]]] = {}
        best: tuple[float, int, int] | None = None
        for from_distance, source in origins:
            if best is not None and from_distance > best[0]:
                break
            component = self.components[source]
            if component not in preferred:
                reachable = nx.descendants(self.condensation, component) | {component}
                preferred[component] = sorted(
                    candidate for destination in reachable
                    for candidate in destinations_by_component.get(destination, ())
                )[:2]
            for to_distance, target in preferred[component]:
                if source != target:
                    pair = (from_distance + to_distance, source, target)
                    if best is None or pair < best:
                        best = pair
                    break
        if best is None:
            raise RouteUnavailable("No passable route connects these points")
        return best[1], best[2]

    @staticmethod
    def edge_allowed(
        edge: Edge,
        *,
        mode: RoutingMode = RoutingMode.RISK_WEIGHTED,
        vehicle_weight_t: float | None = None,
        vehicle_height_m: float | None = None,
        require_hgv: bool = False,
    ) -> bool:
        if edge.blocked:
            return False
        if (require_hgv or mode in {RoutingMode.ESSENTIAL_COMMODITY, RoutingMode.VEHICLE_RESTRICTED}) and not edge.hgv_allowed:
            return False
        if vehicle_weight_t is not None and edge.maxweight_t is not None and vehicle_weight_t > edge.maxweight_t:
            return False
        return not (vehicle_height_m is not None and edge.maxheight_m is not None and vehicle_height_m > edge.maxheight_m)

    def turn_allowed(
        self,
        prev_ways: tuple[int, ...],
        via_node: int,
        next_ways: tuple[int, ...],
        *,
        way_seq: tuple[int, ...] = (),
        is_hgv: bool = False,
    ) -> bool:
        if not next_ways:
            return True
        if via_node in self.restricted_vias and prev_ways:
            for pw in prev_ways:
                key = (pw, via_node)
                only = set(self.only_turns.get(key, ()))
                if is_hgv:
                    only |= self.only_turns_hgv.get(key, set())
                if only and not any(nw in only for nw in next_ways):
                    return False
                banned = set(self.no_turns.get(key, ()))
                if is_hgv:
                    banned |= self.no_turns_hgv.get(key, set())
                if banned and all(nw in banned for nw in next_ways):
                    return False

        if way_seq and self.restricted_way_prefixes:
            # Continuing along the active multi-edge via way does not exit the restriction yet.
            staying_on_via = len(way_seq) >= 2 and any(nw == way_seq[-1] for nw in next_ways)
            if not staying_on_via:
                only_seq = set(self.way_only_turns.get(way_seq, ()))
                if is_hgv:
                    only_seq |= self.way_only_turns_hgv.get(way_seq, set())
                if only_seq and not any(nw in only_seq for nw in next_ways):
                    return False
                banned_seq = set(self.way_no_turns.get(way_seq, ()))
                if is_hgv:
                    banned_seq |= self.way_no_turns_hgv.get(way_seq, set())
                if banned_seq and all(nw in banned_seq for nw in next_ways):
                    return False
        return True

    def advance_way_seq(self, current: tuple[int, ...], edge_ways: tuple[int, ...]) -> tuple[int, ...]:
        if not self.restricted_way_prefixes or not edge_ways:
            return ()
        for w in edge_ways:
            ext = (*current, w)
            if ext in self.restricted_way_prefixes:
                return ext
            if len(current) >= 2 and w == current[-1]:
                return current
            if (w,) in self.restricted_way_prefixes:
                return (w,)
        return ()

    @staticmethod
    def compute_edge_cost(
        edge: Edge,
        alpha: float,
        risk_value: float | None,
        mode: RoutingMode = RoutingMode.RISK_WEIGHTED,
    ) -> float:
        if mode == RoutingMode.SHORTEST:
            return edge.length
        if mode == RoutingMode.FASTEST or alpha == 0:
            return edge.travel
        eff_risk = risk_value if risk_value is not None else UNKNOWN_PENALTY
        if mode == RoutingMode.EMERGENCY:
            # Emergency mode keeps time dominant while penalizing known extreme landslide/flood hazards
            unknown_add = 0.15 if risk_value is None else 0.0
            return edge.travel * (1.0 + min(alpha, 2.0) * (eff_risk**2) + unknown_add)
        return edge.travel * (1.0 + alpha * (eff_risk**2))

    def path(
        self,
        origin: int,
        destination: int,
        alpha: float,
        risks: dict[int, float | None] | None = None,
        *,
        mode: RoutingMode = RoutingMode.RISK_WEIGHTED,
        vehicle_weight_t: float | None = None,
        vehicle_height_m: float | None = None,
        require_hgv: bool = False,
    ) -> list[Edge]:
        if origin not in self.positions or destination not in self.positions:
            raise RouteUnavailable("No passable route connects these points")
        if origin == destination:
            raise RouteUnavailable("Origin and destination must differ")

        def risk(edge: Edge) -> float | None:
            return risks[edge.id] if risks is not None else edge.risk

        def edge_cost(edge: Edge) -> float:
            return self.compute_edge_cost(edge, alpha, risk(edge), mode)

        is_hgv = require_hgv or mode in {RoutingMode.ESSENTIAL_COMMODITY, RoutingMode.VEHICLE_RESTRICTED}
        has_vehicle_limits = (
            is_hgv
            or vehicle_weight_t is not None
            or vehicle_height_m is not None
        )
        has_restrictions = bool(self.restricted_vias or self.restricted_way_prefixes)

        def heuristic(node: int, target: int) -> float:
            dist = GEOD.inv(*self.positions[node], *self.positions[target])[2]
            return dist if mode == RoutingMode.SHORTEST else dist / MAX_SPEED_MPS

        if not has_vehicle_limits and not has_restrictions:
            def cheapest(parallel: dict[int, dict[str, Edge]]) -> Edge:
                return min(
                    (data["edge"] for data in parallel.values()),
                    key=lambda edge: (edge_cost(edge), edge.id),
                )

            def weight(_u: int, _v: int, parallel: dict[int, dict[str, Edge]]) -> float:
                return edge_cost(cheapest(parallel))

            try:
                node_path = nx.astar_path(self.graph, origin, destination, heuristic=heuristic, weight=weight)
            except (nx.NetworkXNoPath, nx.NodeNotFound) as exc:
                raise RouteUnavailable("No passable route connects these points") from exc
            return [cheapest(self.graph[u][v]) for u, v in itertools.pairwise(node_path)]

        # Restricted / vehicle-constrained admissible A* over (node, incoming_ways_if_via, active_way_seq)
        State = tuple[int, tuple[int, ...], tuple[int, ...]]
        start_state: State = (origin, (), ())
        h0 = heuristic(origin, destination)
        heap: list[tuple[float, float, State]] = [(h0, 0.0, start_state)]
        g_best: dict[State, float] = {start_state: 0.0}
        parent: dict[State, tuple[State, Edge]] = {}

        while heap:
            _f, g, state = heapq.heappop(heap)
            if g > g_best.get(state, float("inf")):
                continue
            u, prev_ways, way_seq = state
            if u == destination:
                out: list[Edge] = []
                cur = state
                while cur in parent:
                    prev_state, edge = parent[cur]
                    out.append(edge)
                    cur = prev_state
                out.reverse()
                return out

            for v, parallel in self.graph[u].items():
                eligible = [
                    data["edge"]
                    for data in parallel.values()
                    if self.edge_allowed(
                        data["edge"],
                        mode=mode,
                        vehicle_weight_t=vehicle_weight_t,
                        vehicle_height_m=vehicle_height_m,
                        require_hgv=require_hgv,
                    )
                    and self.turn_allowed(
                        prev_ways,
                        u,
                        data["edge"].osm_ids,
                        way_seq=way_seq,
                        is_hgv=is_hgv,
                    )
                ]
                if not eligible:
                    continue
                # Preserve distinct incoming osm_ids / way prefixes when arriving at a restricted node or prefix.
                preserve_parallel = v in self.restricted_vias or any(
                    self.advance_way_seq(way_seq, e.osm_ids) for e in eligible
                )
                candidates_out = (
                    eligible
                    if preserve_parallel
                    else [min(eligible, key=lambda e: (edge_cost(e), e.id))]
                )
                for edge in candidates_out:
                    ng = g + edge_cost(edge)
                    next_ways = edge.osm_ids if v in self.restricted_vias else ()
                    next_seq = self.advance_way_seq(way_seq, edge.osm_ids)
                    nxt: State = (v, next_ways, next_seq)
                    if ng < g_best.get(nxt, float("inf")):
                        g_best[nxt] = ng
                        parent[nxt] = (state, edge)
                        f_val = ng + heuristic(v, destination)
                        heapq.heappush(heap, (f_val, ng, nxt))

        raise RouteUnavailable("No passable route connects these points")

def score_edges(model: Any, edges: Sequence[Edge], rain: float) -> dict[int, float | None]:
    slopes = np.asarray([edge.slope if edge.slope is not None else np.nan for edge in edges], dtype=float)
    soil = np.asarray([edge.saturation if edge.saturation is not None else np.nan for edge in edges], dtype=float)
    rain_24 = np.full(len(edges), rain, dtype=float)
    if hasattr(model, "predict_9features"):
        elevs = np.asarray([edge.elevation_m if edge.elevation_m is not None else np.nan for edge in edges], dtype=float)
        estimated = score_9features(
            model,
            slopes,
            elevs,
            rain_24,
            rain_24 * 1.6,
            rain_24 * 2.2 + soil * 40.0,
            soil,
        )
    else:
        estimated = score(model, slopes, soil, rain_24)
    return {edge.id: float(value) if np.isfinite(value) else None
            for edge, value in zip(edges, estimated, strict=True)}


# Snapshot identity, including its effective evaluation time, prevents a
# time-only expiry at a reused database revision from reusing an older result.
@dataclass(slots=True)
class ScenarioCache:
    snapshot: Snapshot = field(repr=False)
    lock: Lock = field(default_factory=Lock)
    values: OrderedDict[tuple[int, str, float], dict[int, float | None]] = field(default_factory=OrderedDict)

    def evaluate(self, snapshot_revision: int, model_sha256: str, rain: float,
                 model: XGBClassifier) -> dict[int, float | None]:
        if snapshot_revision != self.snapshot.revision:
            raise ValueError("Scenario snapshot revision mismatch")
        key = (snapshot_revision, model_sha256, rain)
        with self.lock:
            if key not in self.values:
                self.values[key] = score_edges(model, list(self.snapshot.edges.values()), rain)
                if len(self.values) > 8:
                    self.values.popitem(last=False)
            self.values.move_to_end(key)
            return self.values[key]



def district_connectivity(snapshot: Snapshot) -> list[DistrictScore]:
    membership = snapshot.components
    hubs = set()
    for point in HUBS.values():
        try:
            hubs.add(membership[snapshot.snap(point)])
        except RouteUnavailable:
            continue
    grouped: dict[tuple[str, str], list[float]] = defaultdict(lambda: [0.0, 0.0])
    # Count each physical roadway once, while allowing either open directed edge.
    roads: dict[str, tuple[Edge, bool]] = {}
    for edge in snapshot.edges.values():
        reaches_hub = not edge.blocked and membership[edge.u] in hubs and membership[edge.u] == membership[edge.v]
        previous = roads.get(edge.physical_key)
        if previous is None or reaches_hub:
            roads[edge.physical_key] = (edge, reaches_hub)
    for edge, reachable in roads.values():
        if edge.district_id and edge.district:
            totals = grouped[edge.district_id, edge.district]
            totals[0] += edge.length
            totals[1] += edge.length if reachable else 0
    return sorted((DistrictScore(district_id=district_id, district=name, percent=round(100 * connected / length, 1),
                                 mapped_km=round(length / 1000, 1))
                   for (district_id, name), (length, connected) in grouped.items()),
                  key=lambda value: (value.percent, value.district, value.district_id))


class SnapshotRow(TypedDict):
    id: int
    source: int
    target: int
    length_m: float
    base_speed_kmh: float
    slope_deg: float | None
    soil_saturation_index: float | None
    risk_score: float | None
    blocked: bool
    single_lane: bool
    physical_key: str
    district: str | None
    district_id: str | None
    name: str | None
    highway_ref: str | None
    weather_at: datetime | None
    hazard_model_sha256: str | None
    geom_wkb: bytes
    osm_id: NotRequired[list[int]]
    elevation_m: NotRequired[float | None]
    flood_hazard_score: NotRequired[float | None]
    bridge: NotRequired[bool]
    tunnel: NotRequired[bool]
    layer: NotRequired[int]
    maxweight_t: NotRequired[float | None]
    maxheight_m: NotRequired[float | None]
    hgv_allowed: NotRequired[bool]
    highway_type: NotRequired[str]
    oneway: NotRequired[bool]


def build_snapshot(
    rows: Sequence[SnapshotRow],
    revision: int,
    as_of: datetime,
    incident_expiry: datetime | None = None,
    turn_restrictions: Sequence[tuple[Any, ...]] = (),
) -> Snapshot:
    if not rows:
        raise RouteUnavailable("The road network has not been imported")
    graph = nx.MultiDiGraph()
    positions: dict[int, Point] = {}
    edges: dict[int, Edge] = {}
    valid_until = min(as_of + SNAPSHOT_TTL, incident_expiry) if incident_expiry else as_of + SNAPSHOT_TTL
    model_digests: set[str] = set()
    max_weather_at: datetime | None = None
    for row in rows:
        edge_id = row["id"]
        if edge_id in edges:
            raise RouteUnavailable(f"Duplicate road edge ID {edge_id}")
        try:
            shape = from_wkb(row["geom_wkb"])
        except (GEOSException, TypeError, ValueError) as exc:
            raise RouteUnavailable(f"Invalid WKB for road edge {edge_id}") from exc
        if not isinstance(shape, LineString) or shape.is_empty or shape.has_z or getattr(shape, "has_m", False):
            raise RouteUnavailable(f"Invalid 2D road geometry for edge {edge_id}")
        coords = [(float(x), float(y)) for x, y in shape.coords]
        if any(not (-180 <= x <= 180 and -90 <= y <= 90) for x, y in coords):
            raise RouteUnavailable(f"Invalid WGS84 coordinates for edge {edge_id}")
        endpoints = ((row["source"], coords[0]), (row["target"], coords[-1]))
        for node, point in endpoints:
            if positions.setdefault(node, point) != point:
                raise RouteUnavailable(f"Inconsistent coordinates for graph node {node}")
        endpoint_distance = GEOD.inv(*coords[0], *coords[-1])[2]
        length = row["length_m"]
        if not isfinite(length) or length <= 0 or length < endpoint_distance:
            raise RouteUnavailable(f"Geodesic length bound failed for graph edge {edge_id}")
        if not isfinite(row["base_speed_kmh"]) or not 0 < row["base_speed_kmh"] <= MAX_SPEED_MPS * 3.6:
            raise RouteUnavailable(f"Speed bound failed for graph edge {edge_id}")
        weather_at = row["weather_at"]
        if weather_at is not None and (max_weather_at is None or weather_at > max_weather_at):
            max_weather_at = weather_at
        expiry = weather_at + WEATHER_TTL if weather_at is not None else None
        fresh = expiry is not None and as_of < expiry
        if expiry is not None and fresh:
            valid_until = min(valid_until, expiry)
            digest = row["hazard_model_sha256"]
            if row["risk_score"] is not None and digest:
                model_digests.add(digest)
        raw_osm_id = row.get("osm_id")
        osm_ids = tuple(int(v) for v in raw_osm_id) if isinstance(raw_osm_id, (list, tuple)) else ()
        edge = Edge(
            edge_id,
            row["source"],
            row["target"],
            coords,
            length,
            row["base_speed_kmh"] / (2 if row["single_lane"] else 1),
            row["slope_deg"],
            row["soil_saturation_index"] if fresh else None,
            row["risk_score"] if fresh else None,
            row["blocked"],
            row["district"],
            row["district_id"],
            row["physical_key"],
            row["name"],
            row["highway_ref"],
            osm_ids=osm_ids,
            elevation_m=row.get("elevation_m"),
            flood_risk=row.get("flood_hazard_score") if fresh else None,
            bridge=bool(row.get("bridge", False)),
            tunnel=bool(row.get("tunnel", False)),
            layer=int(row.get("layer", 0) or 0),
            maxweight_t=row.get("maxweight_t"),
            maxheight_m=row.get("maxheight_m"),
            hgv_allowed=bool(row.get("hgv_allowed", True)),
            single_lane=bool(row.get("single_lane", False)),
            weather_at=weather_at,
            highway_type=str(row.get("highway_type") or "tertiary"),
            oneway=bool(row.get("oneway", False)),
        )
        graph.add_nodes_from((edge.u, edge.v))
        if not edge.blocked:
            graph.add_edge(edge.u, edge.v, key=edge.id, edge=edge)
        edges[edge.id] = edge

    no_turns: dict[tuple[int, int], set[int]] = defaultdict(set)
    only_turns: dict[tuple[int, int], set[int]] = defaultdict(set)
    no_turns_hgv: dict[tuple[int, int], set[int]] = defaultdict(set)
    only_turns_hgv: dict[tuple[int, int], set[int]] = defaultdict(set)
    way_no_turns: dict[tuple[int, ...], set[int]] = defaultdict(set)
    way_only_turns: dict[tuple[int, ...], set[int]] = defaultdict(set)
    way_no_turns_hgv: dict[tuple[int, ...], set[int]] = defaultdict(set)
    way_only_turns_hgv: dict[tuple[int, ...], set[int]] = defaultdict(set)
    restricted_vias: set[int] = set()
    restricted_way_prefixes: set[tuple[int, ...]] = set()
    for item in turn_restrictions:
        from_way = int(item[0])
        via_node = int(item[1])
        to_way = int(item[2])
        rtype = str(item[3])
        via_kind = str(item[4]) if len(item) >= 5 and item[4] else "node"
        via_ways = tuple(int(w) for w in (item[5] or ())) if len(item) >= 6 else ()
        vehicle = str(item[6]) if len(item) >= 7 and item[6] else "all"
        is_no = rtype.startswith("no_")
        is_only = rtype.startswith("only_")
        if not (is_no or is_only):
            continue
        if via_kind == "way" and via_ways:
            seq = (from_way, *via_ways)
            for prefix_len in range(1, len(seq) + 1):
                restricted_way_prefixes.add(seq[:prefix_len])
            if vehicle == "hgv":
                (way_no_turns_hgv if is_no else way_only_turns_hgv)[seq].add(to_way)
            else:
                (way_no_turns if is_no else way_only_turns)[seq].add(to_way)
        else:
            restricted_vias.add(via_node)
            if vehicle == "hgv":
                (no_turns_hgv if is_no else only_turns_hgv)[(from_way, via_node)].add(to_way)
            else:
                (no_turns if is_no else only_turns)[(from_way, via_node)].add(to_way)

    nodes = list(positions)
    lon, lat = zip(*positions.values(), strict=True)
    index = cKDTree(np.column_stack(METRIC.transform(lon, lat)))
    condensation = nx.condensation(graph)
    snapshot = Snapshot(
        revision,
        graph,
        positions,
        edges,
        nodes,
        index,
        [],
        as_of,
        valid_until,
        condensation.graph["mapping"],
        condensation,
        frozenset(model_digests),
        no_turns=dict(no_turns),
        only_turns=dict(only_turns),
        restricted_vias=frozenset(restricted_vias),
        no_turns_hgv=dict(no_turns_hgv),
        only_turns_hgv=dict(only_turns_hgv),
        way_no_turns=dict(way_no_turns),
        way_only_turns=dict(way_only_turns),
        way_no_turns_hgv=dict(way_no_turns_hgv),
        way_only_turns_hgv=dict(way_only_turns_hgv),
        restricted_way_prefixes=frozenset(restricted_way_prefixes),
        max_weather_at=max_weather_at,
    )
    snapshot.districts = district_connectivity(snapshot)
    return snapshot


class GraphStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self.pool = pool
        self.lock = asyncio.Lock()
        self.snapshot: Snapshot | None = None

    def reusable(self, revision: int, now: datetime) -> bool:
        return self.snapshot is not None and self.snapshot.revision == revision and now < self.snapshot.valid_until

    async def get(self) -> Snapshot:
        revision = await self.pool.fetchval("SELECT revision FROM graph_revision")
        cached = self.snapshot
        if cached is not None and self.reusable(revision, datetime.now(UTC)):
            return cached
        async with self.lock:
            for _ in range(3):
                async with (
                    self.pool.acquire() as conn,
                    conn.transaction(isolation="repeatable_read", readonly=True),
                ):
                    state = await conn.fetchrow("SELECT revision, transaction_timestamp() AS now FROM graph_revision")
                    revision, as_of = state["revision"], state["now"]
                    cached = self.snapshot
                    if cached is not None and self.reusable(revision, as_of):
                        return cached
                    incident_expiry = await conn.fetchval("""SELECT min(routing_valid_until) FROM incidents
                        WHERE NOT resolved AND verified AND NOT needs_road_review AND physical_key IS NOT NULL
                          AND routing_valid_until > transaction_timestamp()""")
                    rows = await conn.fetch("""SELECT id,source,target,osm_id,length_m,base_speed_kmh,slope_deg,
                        elevation_m,soil_saturation_index,flood_hazard_score,risk_score,blocked,single_lane,
                        physical_key,district,district_id,name,highway_ref,highway_type,oneway,weather_at,hazard_model_sha256,
                        bridge,tunnel,layer,maxweight_t,maxheight_m,hgv_allowed,
                        ST_AsBinary(geom) AS geom_wkb
                        FROM effective_road_segments ORDER BY id""")
                    has_way_tr = await conn.fetchval(
                        "SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid = 'turn_restrictions'::regclass AND attname = 'via_kind' AND NOT attisdropped)"
                    )
                    if has_way_tr:
                        tr_rows = await conn.fetch(
                            """
                            SELECT from_osm_way, via_osm_node, to_osm_way, restriction_type,
                                   via_kind, via_osm_ways, applies_to_vehicle
                            FROM turn_restrictions
                            """
                        )
                        restrictions = [
                            (
                                r["from_osm_way"],
                                r["via_osm_node"],
                                r["to_osm_way"],
                                r["restriction_type"],
                                r["via_kind"],
                                tuple(r["via_osm_ways"] or ()),
                                r["applies_to_vehicle"],
                            )
                            for r in tr_rows
                        ]
                    else:
                        tr_rows = await conn.fetch("""SELECT from_osm_way,via_osm_node,to_osm_way,restriction_type
                            FROM turn_restrictions""")
                        restrictions = [(r["from_osm_way"], r["via_osm_node"], r["to_osm_way"], r["restriction_type"]) for r in tr_rows]
                candidate = await asyncio.to_thread(
                    build_snapshot, [cast(SnapshotRow, dict(row)) for row in rows], revision, as_of, incident_expiry, restrictions
                )
                if datetime.now(UTC) < candidate.valid_until:
                    self.snapshot = candidate
                    return candidate
        raise SnapshotUpdating("Road graph changed or expired while it was being loaded")


class SnapshotUpdating(RuntimeError):
    pass



def compare(snapshot: Snapshot, request: RouteRequest,
            risks: dict[int, float | None] | None = None) -> RouteResponse:
    started = perf_counter()
    source, target = snapshot.connected_pair(snapshot.endpoint(request.origin), snapshot.endpoint(request.destination))
    scenario = request.simulation_rain_mm
    alpha = ALPHA[request.risk_aversion]
    vehicle_opts = {
        "vehicle_weight_t": request.vehicle_weight_t,
        "vehicle_height_m": request.vehicle_height_m,
        "require_hgv": request.require_hgv,
    }
    baseline_mode = RoutingMode.SHORTEST if request.mode == RoutingMode.SHORTEST else RoutingMode.FASTEST
    fastest = snapshot.path(source, target, 0, mode=baseline_mode, **vehicle_opts)
    detour = snapshot.path(source, target, alpha, risks, mode=request.mode, **vehicle_opts)

    def risk(edge: Edge) -> float | None:
        return risks[edge.id] if risks is not None else edge.risk

    def junction_bearings_at(node: int) -> list[float]:
        if node not in snapshot.graph:
            return []
        bearings: list[float] = []
        for _, _, data in snapshot.graph.out_edges(node, data=True):
            ed: Edge = data["edge"]
            if len(ed.coords) >= 2:
                az = GEOD.inv(*ed.coords[0], *ed.coords[1])[0]
                bearings.append(round((az + 360.0) % 360.0, 1))
        for _, _, data in snapshot.graph.in_edges(node, data=True):
            ed = data["edge"]
            if len(ed.coords) >= 2:
                az = GEOD.inv(*ed.coords[-1], *ed.coords[-2])[0]
                bearings.append(round((az + 360.0) % 360.0, 1))
        return bearings[:12]

    def summarize(edges: list[Edge], factor: float, mode: RoutingMode) -> RouteLine:
        known = [value for edge in edges if (value := risk(edge)) is not None]
        effective_risks = [value if (value := risk(edge)) is not None else UNKNOWN_PENALTY for edge in edges]
        weighted = sum(
            Snapshot.compute_edge_cost(edge, factor, risk(edge), mode)
            for edge, _value in zip(edges, effective_risks, strict=True)
        )
        return RouteLine(geojson=FeatureCollection(features=[edge.feature(risk(edge), junction_bearings_at(edge.u)) for edge in edges]),
                         distance_m=sum(edge.length for edge in edges), eta_sec=sum(edge.travel for edge in edges),
                         weighted_cost=weighted, unknown_risk_edges=len(edges) - len(known),
                         max_known_risk=max(known, default=None))

    detour_physical = {edge.physical_key for edge in detour}
    avoided = [edge.feature(value) for edge in fastest if edge.physical_key not in detour_physical
               and (value := risk(edge)) is not None and value >= RISK_ALERT]
    fastest_summary = summarize(fastest, 0, baseline_mode)
    detour_summary = summarize(detour, alpha, request.mode)
    identical = [edge.id for edge in fastest] == [edge.id for edge in detour]
    delta_min = round((detour_summary.eta_sec - fastest_summary.eta_sec) / 60.0, 1)
    if identical:
        explanation = (
            f"Mode '{request.mode.value}': baseline and risk-weighted search selected the same "
            f"{len(detour)}-edge path ({detour_summary.unknown_risk_edges} unscored edges)."
        )
    else:
        explanation = (
            f"Mode '{request.mode.value}' bypassed {len(avoided)} elevated-risk segments "
            f"(+{max(0.0, delta_min):.1f} min ETA trade-off; max known risk {detour_summary.max_known_risk or 0:.2f})."
        )
    age_sec = (
        max(0, int((snapshot.as_of - snapshot.max_weather_at).total_seconds()))
        if snapshot.max_weather_at is not None
        else None
    )
    return RouteResponse(revision=snapshot.revision, fastest=fastest_summary,
                         detour=detour_summary, avoided=FeatureCollection(features=avoided),
                         identical=identical,
                         scenario_rain_mm=scenario, latency_ms=round((perf_counter() - started) * 1000, 2),
                         valid_until=snapshot.valid_until,
                         snapped_origin=Position(lon=snapshot.positions[source][0], lat=snapshot.positions[source][1]),
                         snapped_destination=Position(lon=snapshot.positions[target][0], lat=snapshot.positions[target][1]),
                         district_connectivity=snapshot.districts,
                         mode=request.mode,
                         explanation=explanation,
                         risk_data_age_sec=age_sec)
