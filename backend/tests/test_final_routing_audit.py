"""Independent Adversarial Differential Testing for Multi-Mode A* vs Exact State-Space Dijkstra (Section 7)."""

from __future__ import annotations

import heapq
import itertools
import os
import random
from datetime import UTC, datetime, timedelta

import asyncpg
import pytest
from ner.contracts import Aversion, RoutingMode
from ner.routing_engine import ALPHA, GEOD, RouteUnavailable, Snapshot, build_snapshot
from shapely.geometry import LineString


def _independent_state_dijkstra(
    snap: Snapshot,
    origin: int,
    destination: int,
    alpha: float,
    mode: RoutingMode,
    *,
    vehicle_weight_t: float | None = None,
    vehicle_height_m: float | None = None,
    require_hgv: bool = False,
) -> tuple[float, list[int]] | None:
    """Reference zero-heuristic state-space Dijkstra over (node, incoming_ways_if_via)."""
    if origin not in snap.graph or destination not in snap.graph:
        return None
    start = (origin, ())
    dist: dict[tuple[int, tuple[int, ...]], float] = {start: 0.0}
    parent: dict[tuple[int, tuple[int, ...]], tuple[tuple[int, tuple[int, ...]], int]] = {}
    heap: list[tuple[float, tuple[int, tuple[int, ...]]]] = [(0.0, start)]

    while heap:
        cost, st = heapq.heappop(heap)
        if cost > dist.get(st, float("inf")):
            continue
        u, prev_ways = st
        if u == destination:
            path: list[int] = []
            cur = st
            while cur in parent:
                prev_st, eid = parent[cur]
                path.append(eid)
                cur = prev_st
            path.reverse()
            return cost, path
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
                c = snap.compute_edge_cost(e, alpha, e.risk, mode)
                ng = cost + c
                nxt = (v, e.osm_ids if v in snap.restricted_vias else ())
                if ng < dist.get(nxt, float("inf")):
                    dist[nxt] = ng
                    parent[nxt] = (st, e.id)
                    heapq.heappush(heap, (ng, nxt))
    return None


@pytest.mark.parametrize("mode", list(RoutingMode))
def test_200_random_adversarial_multigraphs_per_mode_match_exact_dijkstra(mode: RoutingMode) -> None:
    """1,200 total randomized multigraphs (200/mode) with turn restrictions, limits, and NaN/None risks."""
    rng = random.Random(10_000 + list(RoutingMode).index(mode))
    now = datetime.now(UTC)

    for trial in range(200):
        n_nodes = rng.randint(5, 10)
        coords = {i: (91.70 + 0.01 * i, 26.10 + 0.01 * ((i * 3) % 7)) for i in range(1, n_nodes + 1)}
        rows = []
        eid = 1
        way_id = 100
        # Build multigraph edges including parallel edges, blocked edges, weight/height caps
        for _ in range(rng.randint(12, 26)):
            u = rng.randint(1, n_nodes)
            v = rng.randint(1, n_nodes)
            if u == v:
                continue
            p0, p1 = coords[u], coords[v]
            # Exact geodesic distance lower bound guaranteed >= endpoint distance
            base_dist = GEOD.inv(*p0, *p1)[2]
            length_m = round(base_dist * rng.uniform(1.01, 1.35), 2)
            speed = float(rng.choice([25, 40, 60, 80]))
            risk = None if rng.random() < 0.2 else round(rng.uniform(0.0, 0.99), 3)
            blocked = rng.random() < 0.12
            single_lane = rng.random() < 0.2
            hgv_allowed = rng.random() > 0.18
            maxw = rng.choice([None, 10.0, 18.0, 32.0])
            maxh = rng.choice([None, 3.2, 4.5, 5.5])
            rows.append({
                "id": eid,
                "source": u,
                "target": v,
                "osm_id": [way_id],
                "length_m": length_m,
                "base_speed_kmh": speed,
                "slope_deg": 5.0 if risk is not None else None,
                "elevation_m": 200.0,
                "soil_saturation_index": 0.4,
                "flood_hazard_score": 0.1,
                "risk_score": risk,
                "blocked": blocked,
                "single_lane": single_lane,
                "physical_key": f"pk-{eid}",
                "district": "Kamrup",
                "district_id": "IN-AS-KAM",
                "name": f"Seg-{eid}",
                "highway_ref": "NH-27",
                "weather_at": now - timedelta(minutes=15),
                "hazard_model_sha256": "b" * 64,
                "hgv_allowed": hgv_allowed,
                "maxweight_t": maxw,
                "maxheight_m": maxh,
                "geom_wkb": LineString([p0, p1]).wkb,
            })
            eid += 1
            way_id += 1

        # Add 0..2 turn restrictions referencing real edge way_ids
        restrictions: list[tuple[int, int, int, str]] = []
        if len(rows) >= 3:
            for _ in range(rng.randint(0, 2)):
                r1 = rng.choice(rows)
                cands = [r for r in rows if r["source"] == r1["target"] and r["id"] != r1["id"]]
                if cands:
                    r2 = rng.choice(cands)
                    rtype = rng.choice(["no_left_turn", "only_straight_on"])
                    restrictions.append((r1["osm_id"][0], r1["target"], r2["osm_id"][0], rtype))

        snap = build_snapshot(rows, revision=trial + 1, as_of=now, turn_restrictions=restrictions)
        origin, dest = 1, n_nodes
        alpha = rng.choice(list(ALPHA.values()))
        vw = rng.choice([None, 12.0, 24.0])
        vh = rng.choice([None, 3.5, 4.8])

        ref = _independent_state_dijkstra(
            snap, origin, dest, alpha, mode, vehicle_weight_t=vw, vehicle_height_m=vh
        )
        try:
            got = snap.path(origin, dest, alpha, mode=mode, vehicle_weight_t=vw, vehicle_height_m=vh)
            got_cost = sum(snap.compute_edge_cost(e, alpha, e.risk, mode) for e in got)
        except RouteUnavailable:
            got = None
            got_cost = float("inf")

        if ref is None:
            assert got is None, f"Trial {trial}: A* found path where Dijkstra found None"
        else:
            assert got is not None, f"Trial {trial}: A* missed reachable path of cost {ref[0]}"
            assert abs(got_cost - ref[0]) <= 1e-6, f"Trial {trial}: cost {got_cost} != exact Dijkstra {ref[0]}"


def test_live_all_eight_states_cross_corridor_routes_and_blockage() -> None:
    """Verify real 8-state NER corridors on ner_fresh DB route across all 6 modes."""
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to test live 8-state routing matrix")
    fresh_url = db_url.replace("/ner_test", "/ner_fresh")

    import asyncio

    async def _run() -> None:
        pool = await asyncpg.create_pool(fresh_url, min_size=1, max_size=2)
        try:
            rows = await pool.fetch(
                """SELECT id,source,target,osm_id,length_m,base_speed_kmh,slope_deg,
                elevation_m,soil_saturation_index,flood_hazard_score,risk_score,blocked,single_lane,
                physical_key,district,district_id,name,highway_ref,weather_at,hazard_model_sha256,
                bridge,tunnel,layer,maxweight_t,maxheight_m,hgv_allowed,
                ST_AsBinary(geom) AS geom_wkb
                FROM effective_road_segments ORDER BY id"""
            )
            tr_rows = await pool.fetch(
                "SELECT from_osm_way,via_osm_node,to_osm_way,restriction_type FROM turn_restrictions"
            )
            rev = await pool.fetchval("SELECT revision FROM graph_revision")
        finally:
            await pool.close()

        restrictions = [(r["from_osm_way"], r["via_osm_node"], r["to_osm_way"], r["restriction_type"]) for r in tr_rows]
        snap = build_snapshot([dict(r) for r in rows], revision=rev, as_of=datetime.now(UTC), turn_restrictions=restrictions)

        pairs = [
            ("Guwahati", "Shillong"),   # Assam -> Meghalaya
            ("Guwahati", "Imphal"),     # Assam -> Manipur
            ("Guwahati", "Aizawl"),     # Assam -> Mizoram
            ("Guwahati", "Kohima"),     # Assam -> Nagaland
            ("Guwahati", "Agartala"),   # Assam -> Tripura
            ("Guwahati", "Itanagar"),   # Assam -> Arunachal Pradesh
            ("Guwahati", "Gangtok"),    # Assam -> Sikkim (via N. Bengal connector!)
        ]
        for o_name, d_name in pairs:
            src, dst = snap.connected_pair(snap.endpoint(o_name), snap.endpoint(d_name))
            for mode in RoutingMode:
                path = snap.path(src, dst, ALPHA[Aversion.BALANCED], mode=mode)
                assert len(path) >= 1, f"Empty path for {o_name}->{d_name} ({mode})"
                # Confirm edge topological continuity
                for e1, e2 in itertools.pairwise(path):
                    assert e1.v == e2.u
                    assert snap.edge_allowed(e1, mode=mode)
                assert snap.edge_allowed(path[-1], mode=mode)

    asyncio.run(_run())
