import asyncio
import logging
from collections import deque
from dataclasses import dataclass, field
from datetime import UTC, datetime
from itertools import combinations
from time import monotonic
from typing import Literal
from uuid import NAMESPACE_URL, UUID, uuid5

import asyncpg
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

from .config import HUBS, RISK_ALERT
from .contracts import (
    Alert,
    CorridorRecommendation,
    FleetFrame,
    LogisticsRecommendationsResponse,
    Position,
    RoutingMode,
    VehicleState,
)
from .routing_engine import (
    ALPHA,
    METRIC,
    Aversion,
    Edge,
    GraphStore,
    RouteUnavailable,
    Snapshot,
)

LOG = logging.getLogger(__name__)
CARGOS: tuple[Literal["Medical", "Fuel", "Food Grains"], ...] = ("Medical", "Fuel", "Food Grains")
DEPOTS = (
    "Guwahati",
    "Shillong",
    "Dimapur",
    "Imphal",
    "Silchar",
    "Kohima",
    "Aizawl",
    "Agartala",
    "Gangtok",
    "Itanagar",
    "Dibrugarh",
)
CARGO_PRIORITY: dict[Literal["Medical", "Fuel", "Food Grains"], int] = {
    "Medical": 3,
    "Fuel": 2,
    "Food Grains": 1,
}
KEY_CORRIDORS: tuple[tuple[str, str, Literal["Medical", "Fuel", "Food Grains"]], ...] = (
    ("Guwahati", "Shillong", "Medical"),
    ("Guwahati", "Imphal", "Medical"),
    ("Guwahati", "Itanagar", "Fuel"),
    ("Guwahati", "Gangtok", "Medical"),
    ("Silchar", "Aizawl", "Food Grains"),
    ("Guwahati", "Agartala", "Fuel"),
    ("Dimapur", "Kohima", "Medical"),
    ("Guwahati", "Dibrugarh", "Food Grains"),
)


@dataclass(slots=True)
class Truck:
    id: UUID
    code: str
    cargo: Literal["Medical", "Fuel", "Food Grains"]
    node: int
    target: int
    home: int
    away: int
    route: deque[int] = field(default_factory=deque)
    current: Edge | None = None
    progress: float = 0.0
    plan_generation: tuple[int, datetime] | None = None
    last_state: VehicleState | None = None
    refresh_plan: bool = False
    nearby: dict[str, bool] = field(default_factory=dict)
    retry_at: float = 0.0


class Simulator:
    def __init__(self, store: GraphStore, pool: asyncpg.Pool, scenario: str = "normal", max_vehicles: int = 25) -> None:
        self.store = store
        self.pool = pool
        self.scenario = scenario
        self.max_vehicles = max(1, min(25, max_vehicles))
        self.frame: FleetFrame | None = None
        self.subscribers: set[asyncio.Queue[FleetFrame]] = set()
        self.trucks: list[Truck] = []
        self.snapshot: Snapshot | None = None
        self.hazards: list[Edge] = []
        self.index = STRtree([])
        self.alerts: deque[Alert] = deque(maxlen=60)
        self.hub_pairs: list[tuple[int, int]] = []

    def configure(self, *, scenario: str | None = None, max_vehicles: int | None = None) -> None:
        if scenario in {"normal", "monsoon_surge", "nh6_blockade", "sikkim_relief"}:
            self.scenario = scenario
        if max_vehicles is not None:
            self.max_vehicles = max(1, min(25, max_vehicles))
            if self.snapshot is not None:
                self.trucks = self.trucks[: self.max_vehicles]

    @staticmethod
    def pairs(snapshot: Snapshot) -> list[tuple[int, int]]:
        nearby = [{snapshot.components[node]: (distance, node)
                   for distance, node in reversed(snapshot.candidates(HUBS[name], origin=True))}
                  for name in DEPOTS]
        pairs: list[tuple[int, int]] = []
        for start, finish in combinations(nearby, 2):
            matches = [(start[key][0] + finish[key][0], start[key][1], finish[key][1])
                       for key in start.keys() & finish.keys() if start[key][1] != finish[key][1]]
            if matches:
                _, a, b = min(matches)
                pairs.append((a, b))
        return pairs

    def update(self, snapshot: Snapshot, elapsed: float) -> FleetFrame:
        if self.snapshot is not snapshot:
            self.snapshot = snapshot
            self.hub_pairs = self.pairs(snapshot)
            distinct: dict[str, Edge] = {}
            for edge in snapshot.edges.values():
                if edge.blocked or edge.risk is not None and edge.risk >= RISK_ALERT:
                    previous = distinct.get(edge.physical_key)

                    def priority(value: Edge) -> tuple[bool, float, int]:
                        return value.blocked, value.risk if value.risk is not None else -1.0, -value.id

                    if previous is None or priority(edge) > priority(previous):
                        distinct[edge.physical_key] = edge
            self.hazards = list(distinct.values())
            self.index = STRtree([LineString([METRIC.transform(*p) for p in edge.coords])
                                  for edge in self.hazards])
            for truck in self.trucks:
                truck.refresh_plan = True
                truck.route.clear()
                truck.retry_at = 0
        new_fleet = not self.trucks
        if new_fleet:
            if not self.hub_pairs:
                raise RouteUnavailable("The simulator requires a bidirectionally connected pair of hubs")
            for i in range(self.max_vehicles):
                a, b = self.hub_pairs[i % len(self.hub_pairs)]
                code = f"NER-{i + 1:02}"
                truck = Truck(uuid5(NAMESPACE_URL, f"ner-logistics/simulated/{code}"),
                              code, CARGOS[i % len(CARGOS)], a, b, a, b)
                lon, lat = snapshot.positions[a]
                truck.last_state = VehicleState(id=truck.id, code=code, cargo=truck.cargo,
                    status="waiting", position=Position(lon=lon, lat=lat))
                self.trucks.append(truck)

        states = []
        for i, truck in enumerate(self.trucks):
            try:
                state = self.advance(snapshot, truck, elapsed + (i * 28.0 if new_fleet else 0))
            except Exception:
                LOG.exception("Fleet recovery paused for %s", truck.code)
                state = truck.last_state
                if state is None:
                    lon, lat = HUBS[DEPOTS[i % len(DEPOTS)]]
                    state = VehicleState(id=truck.id, code=truck.code, cargo=truck.cargo,
                        status="waiting", position=Position(lon=lon, lat=lat))
                state = state.model_copy(update={"status": "waiting"})
            truck.last_state = state
            states.append(state)
        return FleetFrame(scenario=self.scenario, revision=snapshot.revision, vehicles=states, alerts=list(self.alerts))

    def advance(self, snapshot: Snapshot, truck: Truck, elapsed: float) -> VehicleState:
        now = monotonic()
        rerouting = truck.refresh_plan
        if any(node not in snapshot.positions for node in (truck.node, truck.home, truck.away, truck.target)):
            if truck.last_state is None or not self.hub_pairs:
                raise RouteUnavailable("No replacement depot available")
            last = truck.last_state.position
            candidates = snapshot.candidates((last.lon, last.lat), origin=True)
            for _, node in candidates:
                destinations = [end for start, end in self.hub_pairs
                                if snapshot.components[start] == snapshot.components[node] and end != node]
                if destinations:
                    truck.node = truck.home = node
                    truck.away = truck.target = destinations[0]
                    truck.current = None
                    truck.progress = 0
                    truck.route.clear()
                    break
            else:
                raise RouteUnavailable("Vehicle cannot be relinked to a live depot")
        while elapsed > 0:
            if truck.current:
                edge = snapshot.edges.get(truck.current.id)
                if (edge is None or edge.physical_key != truck.current.physical_key
                        or edge.u != truck.current.u or edge.v != truck.current.v
                        or edge.coords != truck.current.coords):
                    old_position = self.position(snapshot, truck)
                    truck.node = snapshot.snap((old_position.x, old_position.y))
                    truck.current = None
                    truck.progress = 0
                    truck.route.clear()
                    continue
                if edge.blocked:
                    break
                remaining = (1 - truck.progress) * edge.travel
                if elapsed < remaining:
                    truck.progress += elapsed / edge.travel
                    break
                elapsed -= remaining
                truck.node = edge.v
                truck.current = None
                truck.progress = 0
            if truck.node == truck.target:
                truck.target = truck.away if truck.target == truck.home else truck.home
                truck.route.clear()
                if truck.target == truck.node:
                    break
            if truck.plan_generation != snapshot.generation or not truck.route:
                if truck.plan_generation == snapshot.generation and truck.retry_at > now:
                    break
                truck.plan_generation = snapshot.generation
                truck.refresh_plan = False
                try:
                    truck.route = deque(edge.id for edge in snapshot.path(truck.node, truck.target,
                                                                        ALPHA[Aversion.BALANCED]))
                    truck.retry_at = 0
                except RouteUnavailable:
                    truck.retry_at = now + 30
                    truck.route.clear()
                    break
            if truck.route:
                truck.current = snapshot.edges[truck.route.popleft()]

        position = self.position(snapshot, truck)
        point = Point(METRIC.transform(position.x, position.y))
        hits = self.index.query(point, predicate="dwithin", distance=5000)
        active: dict[str, bool] = {}
        for index in hits:
            edge = self.hazards[int(index)]
            active[edge.physical_key] = edge.blocked
            previous = truck.nearby.get(edge.physical_key)
            if previous is None or (not previous and edge.blocked):
                distance = self.index.geometries[int(index)].distance(point)
                timestamp = datetime.now(UTC)
                self.alerts.appendleft(Alert(id=f"{truck.code}/{edge.id}/{timestamp.isoformat()}",
                    code=truck.code, edge_id=edge.id, distance_m=round(distance), blocked=edge.blocked, time=timestamp))
        truck.nearby = active
        current = snapshot.edges.get(truck.current.id) if truck.current else None
        status = "waiting" if current is None or current.blocked else "rerouting" if rerouting else "moving"
        return VehicleState(id=truck.id, code=truck.code, cargo=truck.cargo, status=status,
                            position=Position(lon=position.x, lat=position.y))

    @staticmethod
    def position(snapshot: Snapshot, truck: Truck) -> Point:
        if truck.current is not None:
            return LineString(truck.current.coords).interpolate(truck.progress, normalized=True)
        return Point(snapshot.positions[truck.node])

    async def run(self) -> None:
        previous = monotonic()
        while True:
            try:
                snapshot = await self.store.get()
                tick = monotonic()
                frame = await asyncio.to_thread(self.update, snapshot, min(tick - previous, 10))
                previous = tick
                records = [(vehicle.id, vehicle.code, vehicle.cargo, vehicle.position.lon, vehicle.position.lat,
                            vehicle.status, {"target": truck.target, "remaining_edge_ids": list(truck.route),
                            "current_edge": truck.current.id if truck.current else None, "simulated": True})
                           for vehicle, truck in zip(frame.vehicles, self.trucks, strict=True)]
                async with self.pool.acquire() as conn:
                    await conn.executemany("""
                        INSERT INTO fleet_vehicles(id,vehicle_code,cargo_type,current_geom,status,assigned_route)
                        VALUES($1,$2,$3,ST_SetSRID(ST_MakePoint($4,$5),4326),$6,$7)
                        ON CONFLICT(id) DO UPDATE SET current_geom=excluded.current_geom,
                            status=excluded.status,assigned_route=excluded.assigned_route,updated_at=now()
                    """, records)
                self.frame = frame
                for queue in self.subscribers:
                    if queue.full():
                        queue.get_nowait()
                    queue.put_nowait(frame)
            except RouteUnavailable as exc:
                self.frame = None
                LOG.warning("Fleet is waiting for a routing graph: %s", exc)
            except Exception:
                self.frame = None
                LOG.exception("Fleet tick failed")
            await asyncio.sleep(2)


def build_logistics_recommendations(
    snapshot: Snapshot,
    facility_counts: dict[str, int] | None = None,
) -> LogisticsRecommendationsResponse:
    """Compute essential commodity corridor triage from live road hazards and depot hubs."""
    blocked_edges = sum(1 for e in snapshot.edges.values() if e.blocked)
    elevated_edges = sum(1 for e in snapshot.edges.values() if e.risk is not None and e.risk >= RISK_ALERT)
    recommendations: list[CorridorRecommendation] = []

    for orig_name, dest_name, cargo in KEY_CORRIDORS:
        orig_pt = HUBS.get(orig_name)
        dest_pt = HUBS.get(dest_name)
        if not orig_pt or not dest_pt:
            continue
        high_risk = 0
        blocked_on_fast = 0
        status: Literal["reroute_advised", "passable_elevated", "clear"] = "clear"
        action = f"Dispatch {cargo} convoy via baseline highway."
        try:
            u, v = snapshot.connected_pair(snapshot.endpoint(orig_name), snapshot.endpoint(dest_name))
            fast_edges = snapshot.path(u, v, 0.0, mode=RoutingMode.FASTEST)
            safe_edges = snapshot.path(u, v, ALPHA[Aversion.BALANCED], mode=RoutingMode.ESSENTIAL_COMMODITY)
            high_risk = sum(1 for e in fast_edges if e.risk is not None and e.risk >= RISK_ALERT)
            blocked_on_fast = sum(1 for e in fast_edges if e.blocked)
            rerouted = [e.id for e in fast_edges] != [e.id for e in safe_edges]
            if rerouted or blocked_on_fast > 0:
                status = "reroute_advised"
                eta_diff = max(0.0, (sum(e.travel for e in safe_edges) - sum(e.travel for e in fast_edges)) / 60.0)
                action = (
                    f"Prioritize {cargo} dispatch on risk-weighted HGV bypass "
                    f"(+{eta_diff:.1f} min, avoids {high_risk} elevated segments)."
                )
            elif high_risk > 0:
                status = "passable_elevated"
                action = (
                    f"Proceed with caution for {cargo}: {high_risk} elevated-risk segments; monitor precipitation & drainage."
                )
        except RouteUnavailable:
            status = "reroute_advised"
            blocked_on_fast = 1
            action = f"Direct road link disrupted for {cargo}; stage inventory at {orig_name} depot and verify alternate bypass."

        recommendations.append(
            CorridorRecommendation(
                corridor=f"{orig_name} -> {dest_name}",
                origin_hub=orig_name,
                destination_hub=dest_name,
                priority_cargo=cargo,
                status=status,
                blocked_edges=blocked_on_fast,
                high_risk_edges=high_risk,
                recommended_action=action,
            )
        )

    recommendations.sort(
        key=lambda r: (
            0 if r.status == "reroute_advised" else 1 if r.status == "passable_elevated" else 2,
            -CARGO_PRIORITY[r.priority_cargo],
        )
    )
    return LogisticsRecommendationsResponse(
        revision=snapshot.revision,
        total_blocked_edges=blocked_edges,
        total_elevated_edges=elevated_edges,
        facility_counts=facility_counts or {},
        recommendations=recommendations,
    )
