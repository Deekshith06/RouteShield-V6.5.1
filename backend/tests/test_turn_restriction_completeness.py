"""Task 2: OSM Turn Restriction Completeness & Server-vs-Offline Differential Routing Parity."""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
from datetime import UTC, datetime, timedelta
from pathlib import Path

import asyncpg
import pytest
from ner.contracts import RoutingMode
from ner.main import _build_offline_graph_bytes
from ner.regions import get_region_pack
from ner.routing_engine import ALPHA, GEOD, build_snapshot
from shapely.geometry import LineString

ROOT = Path(__file__).resolve().parents[2]
EXPECTED_NER_ALL_RELS = {
    11770661,
    11770664,
    11799417,
    12261175,
    16136315,
    16640145,
    18125779,
    18521487,
    19213878,
    19533819,
    20233148,
    21515644,
}


def _db_url() -> str:
    return os.getenv("NER_FRESH_DATABASE_URL") or os.getenv("NER_TEST_DATABASE_URL", "")


def _synthetic_row(
    eid: int,
    u: int,
    v: int,
    osm_id: int,
    coords: list[tuple[float, float]],
    extra_m: float = 0.0,
) -> dict:
    geod_m = float(GEOD.line_length([p[0] for p in coords], [p[1] for p in coords]))
    return {
        "id": eid,
        "source": u,
        "target": v,
        "osm_id": [osm_id],
        "length_m": max(1.0, geod_m + extra_m),
        "base_speed_kmh": 54.0,
        "slope_deg": 4.0,
        "elevation_m": 120.0,
        "soil_saturation_index": 0.2,
        "flood_hazard_score": 0.05,
        "risk_score": 0.1,
        "blocked": False,
        "single_lane": False,
        "physical_key": f"phys-{eid}",
        "district": "Kamrup Metro",
        "district_id": "IND-AS-KAM",
        "name": f"Way {osm_id}",
        "highway_ref": None,
        "weather_at": datetime.now(UTC),
        "hazard_model_sha256": None,
        "bridge": False,
        "tunnel": False,
        "layer": 0,
        "maxweight_t": None,
        "maxheight_m": None,
        "hgv_allowed": True,
        "geom_wkb": LineString(coords).wkb,
    }


def _offline_route_via_frontend_ts(pack_bytes: bytes, req_payload: dict) -> dict:
    """Invoke the real frontend offlineRouter.ts solver through Node/esbuild."""
    script = r"""
const fs = require("node:fs");
const esbuild = require("./frontend/node_modules/esbuild");
const [packPath, reqJson] = process.argv.slice(1);
(async () => {
  const pack = JSON.parse(fs.readFileSync(packPath, "utf-8"));
  const req = JSON.parse(reqJson);
  const out = esbuild.buildSync({
    entryPoints: ["frontend/src/offlineRouter.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
  });
  const b64 = Buffer.from(out.outputFiles[0].text).toString("base64");
  const mod = await import(`data:text/javascript;base64,${b64}`);
  const idx = mod.buildOfflineGraphIndex(pack);
  const res = mod.computeOfflineRoute(idx, req);
  console.log(JSON.stringify(res));
})().catch((err) => { console.error(err); process.exit(1); });
"""
    tmp_pack = ROOT / "backend" / ".pytest_cache" / "diff_pack.json"
    tmp_pack.parent.mkdir(parents=True, exist_ok=True)
    tmp_pack.write_bytes(pack_bytes)
    try:
        proc = subprocess.run(
            ["node", "-e", script, str(tmp_pack), json.dumps(req_payload)],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            check=True,
        )
        return json.loads(proc.stdout.strip().splitlines()[-1])
    finally:
        tmp_pack.unlink(missing_ok=True)


def test_canonical_ner_all_turn_restrictions_complete() -> None:
    """Verify exact 12 canonical ner-all turn restrictions (9 node-via, 3 way-via) with zero lost relations."""
    db_url = _db_url()
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL / NER_FRESH_DATABASE_URL to inspect canonical turn restrictions")

    async def inspect_db() -> tuple[int, list[asyncpg.Record]]:
        conn = await asyncpg.connect(db_url, timeout=10)
        try:
            edge_cnt = await conn.fetchval("SELECT COUNT(*) FROM public.road_segments")
            trs = await conn.fetch(
                "SELECT osm_relation_id, via_kind, applies_to_vehicle, restriction_type FROM public.turn_restrictions ORDER BY osm_relation_id"
            )
            return int(edge_cnt), list(trs)
        finally:
            await conn.close()

    edge_cnt, trs = asyncio.run(inspect_db())
    if edge_cnt != 71129:
        pytest.skip(f"Skipping canonical ner_fresh assertion on non-full DB (edges={edge_cnt})")

    rel_ids = {int(r["osm_relation_id"]) for r in trs}
    assert rel_ids == EXPECTED_NER_ALL_RELS
    assert sum(1 for r in trs if r["via_kind"] == "node") == 9
    assert sum(1 for r in trs if r["via_kind"] == "way") == 3
    assert all(r["applies_to_vehicle"] in {"all", "hgv"} for r in trs)


def test_server_vs_offline_differential_node_way_and_hgv_restrictions() -> None:
    """Differential test: Python Snapshot.path vs frontend/src/offlineRouter.ts across node, way, & HGV restrictions."""
    now = datetime.now(UTC)
    pos = {
        1: (91.70, 26.10),
        2: (91.71, 26.10),
        3: (91.72, 26.10),
        4: (91.72, 26.11),
        5: (91.71, 26.12),
        6: (91.72, 26.12),
    }
    rows = [
        _synthetic_row(1, 1, 2, 10, [pos[1], pos[2]], 0.0),
        _synthetic_row(2, 2, 3, 20, [pos[2], pos[3]], 0.0),
        _synthetic_row(3, 3, 4, 30, [pos[3], pos[4]], 0.0),
        _synthetic_row(4, 2, 5, 40, [pos[2], pos[5]], 200.0),
        _synthetic_row(5, 5, 6, 50, [pos[5], pos[6]], 200.0),
        _synthetic_row(6, 6, 4, 60, [pos[6], pos[4]], 200.0),
        _synthetic_row(7, 3, 6, 31, [pos[3], pos[6]], 100.0),
    ]
    turns = [
        (10, 0, 30, "no_right_turn", "way", (20,), "hgv"),
        (20, 3, 31, "no_left_turn", "node", (), "all"),
    ]
    snap = build_snapshot(rows, 1, now, now + timedelta(hours=1), turns)
    pack_cfg = get_region_pack("ner-all")
    pack_bytes = _build_offline_graph_bytes(pack_cfg, snap, generation=1)
    alpha = ALPHA["balanced"]

    # Case A: fastest (non-HGV) -> only node-via blocks 20->31; way 10->20->30 IS allowed!
    srv_fast = snap.path(1, 4, alpha, mode=RoutingMode.FASTEST, require_hgv=False)
    off_fast = _offline_route_via_frontend_ts(
        pack_bytes,
        {
            "origin": {"lon": pos[1][0], "lat": pos[1][1]},
            "destination": {"lon": pos[4][0], "lat": pos[4][1]},
            "riskAversion": "balanced",
            "mode": "fastest",
            "requireHgv": False,
        },
    )
    assert [e.id for e in srv_fast] == [1, 2, 3]
    assert [int(e["id"]) for e in off_fast["detour"]["edges"]] == [e.id for e in srv_fast]

    # Case B: vehicle_restricted (HGV) -> way-via HGV blocks 10->20->30 AND node-via blocks 20->31 -> detours [1, 4, 5, 6]!
    srv_hgv = snap.path(1, 4, alpha, mode=RoutingMode.VEHICLE_RESTRICTED, require_hgv=True)
    off_hgv = _offline_route_via_frontend_ts(
        pack_bytes,
        {
            "origin": {"lon": pos[1][0], "lat": pos[1][1]},
            "destination": {"lon": pos[4][0], "lat": pos[4][1]},
            "riskAversion": "balanced",
            "mode": "vehicle_restricted",
            "requireHgv": True,
        },
    )
    assert [e.id for e in srv_hgv] == [1, 4, 5, 6]
    assert [int(e["id"]) for e in off_hgv["detour"]["edges"]] == [e.id for e in srv_hgv]


def test_real_ner_fresh_graph_pack_server_vs_offline_corridor_parity() -> None:
    """Export real ner-central-corridor pack from ner_fresh (with real turn restrictions) and check server vs offline parity."""
    db_url = _db_url()
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL / NER_FRESH_DATABASE_URL to test live pack parity")

    async def load_and_export() -> tuple[object, bytes]:
        from ner.routing_engine import GraphStore

        pool = await asyncpg.create_pool(db_url, min_size=1, max_size=2)
        try:
            store = GraphStore(pool)
            snap = await store.get()
            pack_bytes = _build_offline_graph_bytes(get_region_pack("ner-central-corridor"), snap, generation=1)
            return snap, pack_bytes
        finally:
            await pool.close()

    snap, pack_bytes = asyncio.run(load_and_export())
    if len(snap.edges) < 5000:
        pytest.skip("Live pack parity requires full ingested corridor dataset")

    # Verify turn restrictions were packed (node + way) into offline pack
    pack_obj = json.loads(pack_bytes.decode("utf-8"))
    assert len(pack_obj["turn_restrictions"]) >= 5

    # Compare Guwahati -> Shillong fastest & risk_weighted across server Snapshot vs frontend offlineRouter.ts
    g_lon, g_lat = 91.7458, 26.1445
    s_lon, s_lat = 91.8933, 25.5788
    u = snap.endpoint(type("P", (), {"lon": g_lon, "lat": g_lat})())
    v = snap.endpoint(type("P", (), {"lon": s_lon, "lat": s_lat})())
    u_src, v_dst = snap.connected_pair(u, v)

    for mode in (RoutingMode.FASTEST, RoutingMode.RISK_WEIGHTED):
        srv_edges = snap.path(u_src, v_dst, ALPHA["balanced"], mode=mode)
        off_res = _offline_route_via_frontend_ts(
            pack_bytes,
            {
                "origin": {"lon": g_lon, "lat": g_lat},
                "destination": {"lon": s_lon, "lat": s_lat},
                "riskAversion": "balanced",
                "mode": mode.value,
            },
        )
        off_edges = off_res["detour"]["edges"]
        assert abs(sum(e.length for e in srv_edges) - off_res["detour"]["distanceM"]) < 5.0
        assert len(off_edges) == len(srv_edges)
