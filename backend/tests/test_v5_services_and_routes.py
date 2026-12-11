"""V5 backend regression & essential services / SQLite FTS5 / R*Tree verification tests."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient

from ner.main import app

ROOT = Path(__file__).resolve().parents[2]


def test_v5_sqlite_fts5_and_rtree_search_accuracy() -> None:
    sqlite_path = ROOT / "data" / "v5" / "ner_places_v5.sqlite"
    assert sqlite_path.is_file(), "V5 essential services SQLite database must exist"
    conn = sqlite3.connect(str(sqlite_path))
    try:
        total = conn.execute("SELECT count(*) FROM places").fetchone()[0]
        assert total >= 5000

        # FTS5 full-text hospital lookup in Imphal / Manipur
        imphal_hospitals = conn.execute(
            """
            SELECT p.place_id, p.name, p.category, p.state_name
            FROM places_fts f
            JOIN places p ON p.place_id = f.place_id
            WHERE places_fts MATCH 'hospital AND (imphal OR manipur)'
            LIMIT 10
            """
        ).fetchall()
        assert len(imphal_hospitals) >= 1

        # R*Tree spatial bounding lookup around Guwahati [91.65..91.85, 26.05..26.25]
        guwahati_nearby = conn.execute(
            """
            SELECT p.place_id, p.subcategory, p.name
            FROM places_rtree r
            JOIN places p ON p.row_id = r.id
            WHERE r.min_lon >= 91.65 AND r.max_lon <= 91.85
              AND r.min_lat >= 26.05 AND r.max_lat <= 26.25
              AND p.subcategory IN ('hospital', 'fuel')
            """
        ).fetchall()
        assert len(guwahati_nearby) >= 10
    finally:
        conn.close()


def test_v5_offline_places_and_emergency_contacts_endpoints() -> None:
    with TestClient(app) as client:
        sos = client.get("/api/v1/emergency-contacts")
        assert sos.status_code == 200
        sos_data = sos.json()
        assert any(item["number"] == "112" for item in sos_data["national"])
        assert "Assam" in sos_data["states"]
        assert "Manipur" in sos_data["states"]

        places_res = client.get("/api/v1/offline-places?region=manipur")
        assert places_res.status_code == 200
        body = places_res.json()
        assert body["version"] == "5.1"
        assert body["region"] == "manipur"
        assert body["count"] > 100
        assert len(body["places"]) == body["count"]
        assert "emergency_contacts" in body
        contacts_data = body["emergency_contacts"]
        canonical = json.dumps(
            {
                "places": [
                    [
                        p.get("placeId") or "",
                        p.get("sourceRecordId") or "",
                        p.get("sourceProvider") or "",
                        p.get("category") or "",
                        p.get("subcategory") or "",
                        round(float(p.get("lon", 0)) * 1_000_000),
                        round(float(p.get("lat", 0)) * 1_000_000),
                        p.get("name") or "",
                        p.get("localName") or "",
                        p.get("district") or "",
                        p.get("state") or "",
                        p.get("phone") or "",
                        p.get("phoneVerifiedType") or "",
                        p.get("openingHours") or "",
                        p.get("services") or [],
                        p.get("vehicleAccessibility") or "",
                        p.get("roadAssociation") or "",
                        p.get("lastSourceUpdate") or "",
                        p.get("dataConfidence") or "",
                        p.get("sourceReference") or "",
                    ]
                    for p in body["places"]
                ],
                "emergency_contacts": {
                    "version": contacts_data.get("version") or "1.0",
                    "national": [
                        [c.get("id") or "", c.get("number") or "", c.get("label") or ""]
                        for c in contacts_data.get("national", [])
                    ],
                    "states": {
                        st: [[c.get("id") or "", c.get("number") or "", c.get("label") or ""] for c in lst]
                        for st, lst in sorted((contacts_data.get("states") or {}).items())
                    },
                },
            },
            separators=(",", ":"),
            ensure_ascii=False,
        ).encode("utf-8")
        assert hashlib.sha256(canonical).hexdigest() == body["sha256"]


def test_v5_route_geojson_and_offline_graph_include_topology_metadata() -> None:
    with TestClient(app) as client:
        route_res = client.post(
            "/api/v1/route",
            json={"origin": "Guwahati", "destination": "Shillong", "mode": "risk_weighted"},
        )
        assert route_res.status_code == 200
        feat0 = route_res.json()["detour"]["geojson"]["features"][0]["properties"]
        assert "highway_type" in feat0
        assert "bridge" in feat0
        assert "tunnel" in feat0
        assert "length_m" in feat0

        graph_res = client.get("/api/v1/offline-graph?region=meghalaya")
        assert graph_res.status_code == 200
        edge0 = graph_res.json()["edges"][0]
        assert len(edge0) >= 23
        assert isinstance(edge0[20], str)
        assert isinstance(edge0[21], bool)
        assert isinstance(edge0[22], bool)


def test_v51_offline_slm_endpoints_prevent_path_traversal() -> None:
    with TestClient(app) as client:
        res = client.get("/api/v1/offline-slm-manifest")
        assert res.status_code == 200
        trav = client.get("/api/v1/offline-slm/../../ner/main.py")
        assert trav.status_code == 404
