"""Final independent audit regression tests (Section 17 Break-Fix-Retest protocol)."""

from __future__ import annotations

import json
import os
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from ner import config, security
from ner import main as api_main
from ner.contracts import RoutingMode
from ner.routing_engine import build_snapshot
from shapely.geometry import LineString


def _mk_edge(
    eid: int,
    u: int,
    v: int,
    coords: list[tuple[float, float]],
    *,
    length_m: float = 1000.0,
    speed: float = 60.0,
    osm_id: list[int],
    pkey: str,
) -> dict:
    return {
        "id": eid,
        "source": u,
        "target": v,
        "osm_id": osm_id,
        "length_m": length_m,
        "base_speed_kmh": speed,
        "slope_deg": 5.0,
        "elevation_m": 250.0,
        "soil_saturation_index": 0.2,
        "flood_hazard_score": 0.05,
        "risk_score": 0.05,
        "blocked": False,
        "single_lane": False,
        "physical_key": pkey,
        "district": "East Khasi Hills",
        "district_id": "IN-ML-EKH",
        "name": f"Road-{eid}",
        "highway_ref": "NH-6",
        "weather_at": datetime.now(UTC) - timedelta(minutes=10),
        "hazard_model_sha256": "a" * 64,
        "geom_wkb": LineString(coords).wkb,
    }


def test_multigraph_parallel_edge_respects_downstream_only_turn_restriction() -> None:
    """DEFECT-05: A cheaper parallel edge u->v must NOT shadow another u->v edge needed for an only_turn at v."""
    rows = [
        # Two parallel edges from 1 -> 2:
        # edge 1 (way 101) is shorter (900m) but at node 2 has NO valid continuation under only_turn(102, 2, 200)
        _mk_edge(1, 1, 2, [(91.740, 26.140), (91.749, 26.140)], length_m=900.0, osm_id=[101], pkey="pk-1a"),
        # edge 2 (way 102) is 1200m and satisfies only_turn(102 -> 200 at via node 2)
        _mk_edge(2, 1, 2, [(91.740, 26.140), (91.745, 26.141), (91.749, 26.140)], length_m=1200.0, osm_id=[102], pkey="pk-1b"),
        # continuation 2 -> 3 on way 200
        _mk_edge(3, 2, 3, [(91.749, 26.140), (91.759, 26.140)], length_m=1000.0, osm_id=[200], pkey="pk-2"),
    ]
    # Add dummy edge on way 300 so way 101 is subject to no_turn at node 2 -> 200
    restrictions = [
        (101, 2, 200, "no_straight_on"),
        (102, 2, 200, "only_straight_on"),
    ]
    snap = build_snapshot(rows, revision=1, as_of=datetime.now(UTC), turn_restrictions=restrictions)
    path = snap.path(1, 3, alpha=0.0, mode=RoutingMode.SHORTEST)
    assert [e.id for e in path] == [2, 3]


def test_database_url_respects_port_and_name(monkeypatch: pytest.MonkeyPatch) -> None:
    """DEFECT-07: config.database_url() must honor NER_DB_PORT and NER_DB_NAME."""
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("NER_DB_HOST", "127.0.0.1")
    monkeypatch.setenv("NER_DB_PORT", "55432")
    monkeypatch.setenv("NER_DB_NAME", "ner_custom")
    monkeypatch.setenv("NER_DB_USER", "ner_web")
    monkeypatch.setenv("NER_DB_PASSWORD", "secret")
    assert config.database_url() == "postgresql://ner_web:secret@127.0.0.1:55432/ner_custom"


def test_score_9features_preserves_nan_when_elevation_missing_and_flood_ordering() -> None:
    """Section 5 fix: Missing DEM elevation must stay NaN instead of synthesizing fallback elevation."""
    import math

    import numpy as np
    from ner import ml_hazard_model

    model, _ = ml_hazard_model.load_model_with_digest()
    scores = ml_hazard_model.score_9features(
        model,
        np.array([np.nan, 25.0, 45.0, 5.0]),
        np.array([500.0, np.nan, 1800.0, 200.0]),
        np.array([80.0, 80.0, 250.0, 0.0]),
        np.array([120.0, 120.0, 400.0, 0.0]),
        np.array([200.0, 200.0, 700.0, 0.0]),
        np.array([0.8, 0.8, 1.0, 0.1]),
        month=7,
    )
    assert math.isnan(scores[0])
    assert math.isnan(scores[1])
    assert np.isfinite(scores[2]) and np.isfinite(scores[3])
    assert scores[2] > scores[3]

    q_low = ml_hazard_model.flood_hazard_from_discharge(0.5, 5.0, 400.0)
    q_med = ml_hazard_model.flood_hazard_from_discharge(50.0, 80.0, 120.0)
    q_high = ml_hazard_model.flood_hazard_from_discharge(500.0, 150.0, 80.0)
    assert q_low is not None and q_med is not None and q_high is not None
    assert q_low < q_med < q_high
    assert ml_hazard_model.flood_hazard_from_discharge(None, 80.0, 120.0) is None


def test_production_auth_fails_closed_without_explicit_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    """DEFECT-04: Production mode must reject built-in dev fallback passwords."""
    monkeypatch.setenv("NER_ENV", "production")
    monkeypatch.setenv("NER_SESSION_SECRET", "a-strong-unique-prod-secret-value-0001")
    monkeypatch.delenv("NER_ALLOW_DEV_DEFAULTS", raising=False)
    monkeypatch.delenv("NER_AUTH_USERS_JSON", raising=False)
    monkeypatch.delenv("NER_ADMIN_PASSWORD", raising=False)
    security.reset_auth_cache()
    try:
        assert security.authenticate_user("admin", "ner-admin-local-only") is None
    finally:
        monkeypatch.delenv("NER_ENV", raising=False)
        security.reset_auth_cache()


def test_public_incidents_strip_pii_and_logout_revokes_token(monkeypatch: pytest.MonkeyPatch) -> None:
    """DEFECT-03 & DEFECT-04: Unauthenticated /incidents must omit reporter PII, and /auth/logout must revoke jti."""
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL for live FastAPI regression tests")

    fresh_url = db_url.replace("/ner_test", "/ner_fresh").replace("ner_admin:test_admin_pw", "ner_web:web_pw")
    monkeypatch.setenv("DATABASE_URL", fresh_url)
    monkeypatch.setenv("NER_FLEET_ENABLED", "false")
    monkeypatch.setenv("NER_ALLOW_DEV_DEFAULTS", "1")
    security.reset_auth_cache()

    with TestClient(api_main.app) as client:
        tok = client.post(
            "/api/v1/auth/login",
            json={"username": "reviewer", "password": os.getenv("NER_REVIEWER_PASSWORD", "ner-reviewer-local")},
        ).json()["access_token"]

        # X-Session-Token must also authenticate (for Caddy gateway passthrough)
        me_x = client.get("/api/v1/auth/me", headers={"X-Session-Token": tok})
        assert me_x.status_code == 200
        assert me_x.json()["role"] == "Reviewer"

        # Unauthenticated incident reporting is rejected (PUBLIC-002)
        inc_id = str(uuid.uuid4())
        payload = {
            "id": inc_id,
            "position": {"lon": 91.7458, "lat": 26.1445},
            "incident_type": "landslide",
            "severity": 4,
            "passability": "blocked",
            "reported_at": datetime.now(UTC).isoformat(),
            "location_source": "manual",
            "description": "Private witness phone +91-9876543210 near Jorabat",
            "reporter_name": "Ramesh Sharma",
        }
        assert client.post("/api/v1/incidents", data={"report": json.dumps(payload)}).status_code == 401

        # Authenticated incident submission stamps server-verified identity
        r_post = client.post(
            "/api/v1/incidents",
            headers={"Authorization": f"Bearer {tok}"},
            data={"report": json.dumps(payload)},
        )
        assert r_post.status_code == 200

        # Public GET /api/v1/incidents must NOT leak reporter_name or raw description PII
        pub = client.get("/api/v1/incidents")
        assert pub.status_code == 200
        feats = [f for f in pub.json()["features"] if f["properties"]["id"] == inc_id]
        assert len(feats) == 1
        props = feats[0]["properties"]
        assert "reporter_name" not in props
        assert "description" not in props

        # Authenticated queue preserves verified operator provenance and description
        queue = client.get("/api/v1/incidents/queue", headers={"X-Session-Token": tok})
        assert queue.status_code == 200
        q_match = [r for r in queue.json() if r["id"] == inc_id]
        assert q_match and q_match[0]["reporter_username"] == "reviewer" and "Private witness" in q_match[0]["description"]

        # Resolve test incident cleanly
        client.post(
            f"/api/v1/incidents/{inc_id}/reconcile",
            headers={"Authorization": f"Bearer {tok}"},
            json={"resolved": True, "needs_road_review": False, "note": "Cleanup test incident"},
        )

        # Logout must revoke token immediately
        out = client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {tok}"})
        assert out.status_code == 200
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 401
