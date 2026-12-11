"""Phase 3 routing correctness, independent Dijkstra differential oracle, and adversarial tests."""

from __future__ import annotations

import heapq
import math
from datetime import UTC, datetime

import pytest
from ner.contracts import Position, RouteRequest, RoutingMode
from ner.routing_engine import (
    GEOD,
    Edge,
    RouteUnavailable,
    Snapshot,
    SnapshotRow,
    build_snapshot,
    compare,
)
from shapely.geometry import LineString


def _row(
    eid: int,
    u: int,
    v: int,
    p1: tuple[float, float],
    p2: tuple[float, float],
    *,
    speed: float = 50.0,
    risk: float | None = 0.1,
    blocked: bool = False,
    single_lane: bool = False,
    osm_id: list[int] | None = None,
    maxweight_t: float | None = None,
    maxheight_m: float | None = None,
    hgv_allowed: bool = True,
    bridge: bool = False,
    tunnel: bool = False,
    length_override: float | None = None,
) -> SnapshotRow:
    dist = GEOD.inv(*p1, *p2)[2]
    return {
        "id": eid,
        "source": u,
        "target": v,
        "length_m": dist if length_override is None else length_override,
        "base_speed_kmh": speed,
        "slope_deg": 12.0,
        "soil_saturation_index": 0.3,
        "risk_score": risk,
        "blocked": blocked,
        "single_lane": single_lane,
        "physical_key": f"pk-{min(u, v)}-{max(u, v)}-{eid}",
        "district": "Kamrup",
        "district_id": "D1",
        "name": f"Road-{eid}",
        "highway_ref": f"NH-{eid}",
        "weather_at": datetime.now(UTC),
        "hazard_model_sha256": "a" * 64,
        "geom_wkb": LineString([p1, p2]).wkb,
        "osm_id": osm_id or [1000 + eid],
        "maxweight_t": maxweight_t,
        "maxheight_m": maxheight_m,
        "hgv_allowed": hgv_allowed,
        "bridge": bridge,
        "tunnel": tunnel,
    }


def independent_dijkstra(
    snap: Snapshot,
    origin: int,
    destination: int,
    alpha: float,
    mode: RoutingMode,
    *,
    vehicle_weight_t: float | None = None,
    vehicle_height_m: float | None = None,
    require_hgv: bool = False,
) -> tuple[float, list[Edge]]:
    """Independent reference Dijkstra without A* heuristic for differential optimality checking."""
    State = tuple[int, tuple[int, ...]]
    start: State = (origin, ())
    dist: dict[State, float] = {start: 0.0}
    parent: dict[State, tuple[State, Edge]] = {}
    pq: list[tuple[float, State]] = [(0.0, start)]
    while pq:
        g, state = heapq.heappop(pq)
        if g > dist.get(state, math.inf):
            continue
        u, prev_ways = state
        if u == destination:
            path: list[Edge] = []
            cur = state
            while cur in parent:
                ps, e = parent[cur]
                path.append(e)
                cur = ps
            path.reverse()
            return g, path
        for v, parallel in snap.graph[u].items():
            for data in parallel.values():
                e = data["edge"]
                if not snap.edge_allowed(
                    e,
                    mode=mode,
                    vehicle_weight_t=vehicle_weight_t,
                    vehicle_height_m=vehicle_height_m,
                    require_hgv=require_hgv,
                ):
                    continue
                if not snap.turn_allowed(prev_ways, u, e.osm_ids):
                    continue
                cost = snap.compute_edge_cost(e, alpha, e.risk, mode)
                ng = g + cost
                nxt: State = (v, e.osm_ids if v in snap.restricted_vias else ())
                if ng < dist.get(nxt, math.inf):
                    dist[nxt] = ng
                    parent[nxt] = (state, e)
                    heapq.heappush(pq, (ng, nxt))
    raise RouteUnavailable("No path in independent Dijkstra")


def test_differential_astar_matches_independent_dijkstra_across_all_modes() -> None:
    p1 = (91.70, 26.10)
    p2 = (91.75, 26.10)  # direct corridor
    p3 = (91.72, 26.13)  # northern safer detour
    p4 = (91.72, 26.07)  # southern shorter-but-slow road
    p5 = (91.80, 26.10)
    rows = [
        _row(1, 1, 2, p1, p2, speed=80.0, risk=0.92),
        _row(2, 2, 5, p2, p5, speed=80.0, risk=0.90),
        _row(3, 1, 3, p1, p3, speed=50.0, risk=0.05),
        _row(4, 3, 5, p3, p5, speed=50.0, risk=0.05),
        _row(5, 1, 4, p1, p4, speed=25.0, risk=0.40),
        _row(6, 4, 5, p4, p5, speed=25.0, risk=0.40),
    ]
    snap = build_snapshot(rows, 1, datetime.now(UTC))
    for mode, alpha in [
        (RoutingMode.FASTEST, 0.0),
        (RoutingMode.SHORTEST, 0.0),
        (RoutingMode.RISK_WEIGHTED, 4.0),
        (RoutingMode.RISK_WEIGHTED, 12.0),
        (RoutingMode.EMERGENCY, 4.0),
        (RoutingMode.ESSENTIAL_COMMODITY, 4.0),
    ]:
        astar_edges = snap.path(1, 5, alpha, mode=mode)
        astar_cost = sum(snap.compute_edge_cost(e, alpha, e.risk, mode) for e in astar_edges)
        dijk_cost, _ = independent_dijkstra(snap, 1, 5, alpha, mode)
        assert astar_cost == pytest.approx(dijk_cost, rel=1e-9, abs=1e-6)


def test_turn_restrictions_and_vehicle_restrictions_enforced() -> None:
    p1 = (91.70, 26.10)
    p2 = (91.74, 26.10)
    p3 = (91.78, 26.10)
    p4 = (91.74, 26.14)
    rows = [
        _row(1, 1, 2, p1, p2, osm_id=[101], speed=70.0),
        # Direct continuation banned via turn restriction (101 -> node 2 -> 102)
        _row(2, 2, 3, p2, p3, osm_id=[102], speed=70.0),
        # Alternative loop through node 4
        _row(3, 2, 4, p2, p4, osm_id=[103], speed=50.0),
        # Fast bridge with 10t weight & 3.5m height limit
        _row(4, 4, 3, p4, p3, osm_id=[104], speed=60.0, maxweight_t=10.0, maxheight_m=3.5, bridge=True),
        # Slower heavy-duty bypass (4 -> 3, 25 km/h, 30t weight limit, hgv_allowed=True)
        _row(5, 4, 3, p4, p3, osm_id=[105], speed=25.0, maxweight_t=30.0, hgv_allowed=True),
    ]
    snap = build_snapshot(rows, 1, datetime.now(UTC), turn_restrictions=[(101, 2, 102, "no_straight_on")])
    # Light vehicle avoids banned turn 101->102 and picks faster bridge 4
    light_path = snap.path(1, 3, 0.0, mode=RoutingMode.FASTEST)
    assert [e.id for e in light_path] == [1, 3, 4]

    # 18t truck cannot cross 10t bridge 4, so must use heavy bypass 5
    heavy_path = snap.path(1, 3, 4.0, mode=RoutingMode.VEHICLE_RESTRICTED, vehicle_weight_t=18.0)
    assert [e.id for e in heavy_path] == [1, 3, 5]

    # 40t convoy exceeds all available links on 4->3
    with pytest.raises(RouteUnavailable, match="No passable route"):
        snap.path(1, 3, 4.0, mode=RoutingMode.VEHICLE_RESTRICTED, vehicle_weight_t=40.0)


def test_adversarial_routing_invariants_and_failure_boundaries() -> None:
    p1, p2, p3 = (91.70, 26.10), (91.74, 26.10), (91.78, 26.10)
    # Duplicate edge IDs rejected
    with pytest.raises(RouteUnavailable, match="Duplicate road edge ID"):
        build_snapshot([_row(1, 1, 2, p1, p2), _row(1, 2, 3, p2, p3)], 1, datetime.now(UTC))

    # Nonfinite or negative length/speed rejected
    with pytest.raises(RouteUnavailable, match="Geodesic length bound"):
        build_snapshot([_row(1, 1, 2, p1, p2, length_override=float("nan"))], 1, datetime.now(UTC))
    with pytest.raises(RouteUnavailable, match="Geodesic length bound"):
        build_snapshot([_row(1, 1, 2, p1, p2, length_override=0.0)], 1, datetime.now(UTC))
    with pytest.raises(RouteUnavailable, match="Speed bound"):
        build_snapshot([_row(1, 1, 2, p1, p2, speed=float("inf"))], 1, datetime.now(UTC))

    # Same origin & destination rejected
    snap = build_snapshot([_row(1, 1, 2, p1, p2), _row(2, 2, 3, p2, p3)], 1, datetime.now(UTC))
    with pytest.raises(RouteUnavailable, match="differ"):
        compare(snap, RouteRequest(origin=Position(lon=p1[0], lat=p1[1]), destination=Position(lon=p1[0], lat=p1[1])))

    # Origin outside coverage rejected
    with pytest.raises(RouteUnavailable, match="within 8 km"):
        compare(snap, RouteRequest(origin=Position(lon=77.2, lat=28.6), destination=Position(lon=p2[0], lat=p2[1])))

    # Missing risk data stays None and increments unknown_risk_edges without crashing
    unknown_snap = build_snapshot([_row(1, 1, 2, p1, p2, risk=None)], 1, datetime.now(UTC))
    res = compare(
        unknown_snap,
        RouteRequest(origin=Position(lon=p1[0], lat=p1[1]), destination=Position(lon=p2[0], lat=p2[1])),
    )
    assert res.detour.unknown_risk_edges == 1
    assert "not a safety guarantee" in res.safety_disclaimer


def test_hypothesis_random_dag_differential_astar_vs_dijkstra() -> None:
    """Property-based fuzzing over random weighted multigraphs verifying A* matches independent Dijkstra."""
    from hypothesis import given, settings
    from hypothesis import strategies as st

    coords = [
        (91.70, 26.10),
        (91.73, 26.12),
        (91.74, 26.08),
        (91.77, 26.13),
        (91.78, 26.09),
        (91.82, 26.10),
    ]

    @given(
        speeds=st.lists(st.floats(min_value=15.0, max_value=100.0, allow_nan=False, allow_infinity=False), min_size=10, max_size=10),
        risks=st.lists(st.one_of(st.none(), st.floats(min_value=0.0, max_value=1.0, allow_nan=False, allow_infinity=False)), min_size=10, max_size=10),
        mode=st.sampled_from(list(RoutingMode)),
        alpha=st.sampled_from([0.0, 1.0, 4.0, 12.0]),
    )
    @settings(max_examples=40, deadline=None)
    def _prop(speeds: list[float], risks: list[float | None], mode: RoutingMode, alpha: float) -> None:
        edges_def = [
            (0, 1), (0, 2), (1, 3), (1, 4), (2, 1), (2, 4), (3, 5), (4, 3), (4, 5), (0, 5),
        ]
        rows = [
            _row(idx + 1, u + 1, v + 1, coords[u], coords[v], speed=speeds[idx], risk=risks[idx])
            for idx, (u, v) in enumerate(edges_def)
        ]
        snap = build_snapshot(rows, 1, datetime.now(UTC))
        astar_edges = snap.path(1, 6, alpha, mode=mode)
        astar_cost = sum(snap.compute_edge_cost(e, alpha, e.risk, mode) for e in astar_edges)
        dijk_cost, _ = independent_dijkstra(snap, 1, 6, alpha, mode)
        assert astar_cost == pytest.approx(dijk_cost, rel=1e-9, abs=1e-6)

    _prop()


def test_concurrent_scenario_evaluation_and_snapshot_isolation() -> None:
    """Thread-safe Snapshot.evaluate_scenario across concurrent threads never races or corrupts entries."""
    from concurrent.futures import ThreadPoolExecutor

    p1, p2, p3 = (91.70, 26.10), (91.74, 26.10), (91.78, 26.10)

    class _DummyModel:
        def predict_proba(self, x):
            import numpy as np
            p = np.clip(0.01 * x[:, 0] + 0.002 * x[:, 2], 0.01, 0.99)
            return np.column_stack((1.0 - p, p))

    snap = build_snapshot([_row(1, 1, 2, p1, p2), _row(2, 2, 3, p2, p3)], 7, datetime.now(UTC))
    model = _DummyModel()

    def worker(rain: float) -> tuple[float, dict[int, float | None]]:
        return rain, snap.evaluate_scenario("a" * 64, rain, model)

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(worker, [10.0, 25.0, 50.0, 100.0] * 6))
    for rain, mapping in results:
        assert set(mapping) == {1, 2}
        assert all(0.0 <= v <= 1.0 for v in mapping.values() if v is not None)
    assert len(snap.scenario_values) <= 8
