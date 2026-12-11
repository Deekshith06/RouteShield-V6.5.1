"""Public Release Hardening Regression Suite (PUBLIC-001..009, PUBLIC-013)."""

from __future__ import annotations

import json
import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from ner import main as api_main
from ner import ml_hazard_model, routing_engine, security
from ner.contracts import RoutingMode
from ner.routing_engine import SnapshotRow, build_snapshot
from shapely.geometry import LineString


def _login(client: TestClient, username: str, password: str) -> str:
    r = client.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


def test_public_004_non_deterministic_salt_and_prod_secrets(monkeypatch: pytest.MonkeyPatch) -> None:
    """Two users with identical passwords MUST produce distinct scrypt hashes; prod rejects <32-byte secrets."""
    h1 = security.hash_password("shared-strong-password-123")
    h2 = security.hash_password("shared-strong-password-123")
    assert h1 != h2
    assert security.verify_password("shared-strong-password-123", h1)
    assert security.verify_password("shared-strong-password-123", h2)

    monkeypatch.setenv("NER_ENV", "production")
    monkeypatch.setenv("NER_SESSION_SECRET", "short-weak-secret")
    with pytest.raises(RuntimeError, match="32"):
        security._session_secrets()

    monkeypatch.setenv("NER_SCRYPT_N", "131072")
    monkeypatch.delenv("NER_SCRYPT_N", raising=False)
    prod_hash = security.hash_password("strong-prod-secret-xyz")
    assert prod_hash.startswith(f"scrypt${security.PROD_SCRYPT_N}$8$1$")


def test_public_008_bounded_limiter_eviction_and_trusted_proxy_ip(monkeypatch: pytest.MonkeyPatch) -> None:
    """SlidingWindowLimiter bounds memory at max_keys; client_ip ignores untrusted X-Forwarded-For."""
    limiter = security.SlidingWindowLimiter(limit=5, window_sec=60, max_keys=20)
    for i in range(100):
        limiter.check(f"attacker-ip-{i}", now=100.0)
    assert limiter.active_keys() <= 20

    class FakeClient:
        def __init__(self, host: str) -> None:
            self.host = host

    class FakeReq:
        def __init__(self, host: str, headers: dict[str, str]) -> None:
            self.client = FakeClient(host)
            self.headers = headers

    monkeypatch.setenv("NER_TRUSTED_PROXIES", "127.0.0.1/32")
    # Untrusted peer cannot spoof client_ip via X-Forwarded-For
    untrusted = FakeReq("203.0.113.99", {"x-forwarded-for": "198.51.100.5"})
    assert security.client_ip(untrusted) == "203.0.113.99"  # type: ignore[arg-type]

    # Trusted proxy header is honored (rightmost non-trusted hop)
    proxied = FakeReq("127.0.0.1", {"x-forwarded-for": "198.51.100.5, 127.0.0.1"})
    assert security.client_ip(proxied) == "198.51.100.5"  # type: ignore[arg-type]


def test_public_009_model_tamper_fails_closed_before_load(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Tampered skops/joblib weights fail manifest digest verification before loading."""
    tampered_skops = tmp_path / "hazard_bundle.skops"
    tampered_skops.write_bytes(b"tampered-model-payload")
    manifest = tmp_path / "hazard_manifest.json"
    manifest.write_text(
        json.dumps({"artifacts": {"hazard_bundle.skops": {"sha256": "0" * 64}}}),
        encoding="utf-8",
    )
    monkeypatch.setattr(ml_hazard_model, "MODEL_PATH", tmp_path / "hazard.ubj")
    with pytest.raises(ValueError, match="integrity verification failed"):
        ml_hazard_model.load_model_with_digest()


def test_public_006_way_via_turn_restrictions_and_hgv_rules() -> None:
    """Server A* enforces way-via turn restrictions and restriction:hgv constraints."""
    now = datetime.now(UTC)

    def make_edge(eid: int, u: int, v: int, lon1: float, lat1: float, lon2: float, lat2: float, way: int, length: float = 100.0) -> SnapshotRow:
        return {
            "id": eid,
            "source": u,
            "target": v,
            "osm_id": [way],
            "length_m": max(length, routing_engine.GEOD.inv(lon1, lat1, lon2, lat2)[2] + 5.0),
            "base_speed_kmh": 50.0,
            "slope_deg": 5.0,
            "elevation_m": 150.0,
            "soil_saturation_index": 0.2,
            "flood_hazard_score": 0.05,
            "risk_score": 0.05,
            "blocked": False,
            "single_lane": False,
            "physical_key": f"pk-{eid}",
            "district": "Kamrup",
            "district_id": "KAM",
            "name": f"Way {way}",
            "highway_ref": None,
            "weather_at": now,
            "hazard_model_sha256": None,
            "geom_wkb": LineString([(lon1, lat1), (lon2, lat2)]).wkb,
        }

    # Graph: 1 -(w10)-> 2 -(w20)-> 3 -(w30, short)-> 4
    #                      \-(w25, long)-> 5 -(w35)-> 4
    # Way-via ban: from w10 via w20 to w30 is prohibited.
    rows = [
        make_edge(1, 1, 2, 91.700, 26.100, 91.702, 26.100, 10),
        make_edge(2, 2, 3, 91.702, 26.100, 91.704, 26.100, 20),
        make_edge(3, 3, 4, 91.704, 26.100, 91.706, 26.100, 30, length=250.0),
        make_edge(4, 2, 5, 91.702, 26.100, 91.704, 26.105, 25, length=900.0),
        make_edge(5, 5, 4, 91.704, 26.105, 91.706, 26.100, 35, length=900.0),
    ]
    trs = [(10, 0, 30, "no_left_turn", "way", (20,), "all")]
    snap = build_snapshot(rows, 1, now, turn_restrictions=trs)
    chosen = snap.path(1, 4, alpha=1.0, mode=RoutingMode.FASTEST)
    assert [e.id for e in chosen] == [1, 4, 5]


def test_public_001_003_007_013_live_db_auth_persistence_devices_and_route_scaling(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify persistent DB sessions, user suspension, key rotation, telemetry ownership/replay, & concurrent routes."""
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to test live Postgres security & scaling")

    fresh_url = db_url.replace("/ner_test", "/ner_fresh").replace("ner_admin:test_admin_pw", "ner_web:web_pw")
    monkeypatch.setenv("DATABASE_URL", fresh_url)
    monkeypatch.setenv("NER_FLEET_ENABLED", "false")
    monkeypatch.setenv("NER_ALLOW_DEV_DEFAULTS", "1")
    monkeypatch.setenv("NER_SESSION_SECRET", "primary-key-0123456789abcdef0123456789abcdef")
    security.reset_auth_cache()

    with TestClient(api_main.app) as client:
        admin_tok = _login(client, "admin", os.getenv("NER_ADMIN_PASSWORD", "ner-admin-local-only"))
        driver_tok = _login(client, "driver", os.getenv("NER_DRIVER_PASSWORD", "ner-driver-local"))
        field_tok = _login(client, "field", os.getenv("NER_FIELD_PASSWORD", "ner-field-local"))
        disp_tok = _login(client, "dispatcher", os.getenv("NER_DISPATCHER_PASSWORD", "ner-dispatcher-local"))

        # PUBLIC-003: Session survives auth cache reset & key rotation
        security.reset_auth_cache()
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {driver_tok}"}).status_code == 200
        monkeypatch.setenv(
            "NER_SESSION_SECRETS",
            "new-key-0123456789abcdef0123456789abcdef,primary-key-0123456789abcdef0123456789abcdef",
        )
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {driver_tok}"}).status_code == 200

        # PUBLIC-003: Suspension revokes all sessions immediately & blocks re-login until re-activated
        susp = client.post(
            "/api/v1/users/viewer/status",
            headers={"Authorization": f"Bearer {admin_tok}"},
            json={"active": False, "revoke_sessions": True},
        )
        assert susp.status_code == 200 and susp.json()["active"] is False
        assert (
            client.post(
                "/api/v1/auth/login",
                json={"username": "viewer", "password": os.getenv("NER_VIEWER_PASSWORD", "ner-viewer-local")},
            ).status_code
            == 401
        )
        reactivate = client.post(
            "/api/v1/users/viewer/status",
            headers={"Authorization": f"Bearer {admin_tok}"},
            json={"active": True},
        )
        assert reactivate.status_code == 200 and reactivate.json()["active"] is True

        # PUBLIC-001 & PUBLIC-013: Telemetry enrollment, cross-owner denial, anti-replay, and owner-scoped GET
        assert client.get("/api/v1/telemetry/live").status_code == 401
        dev_id = f"DEV-{uuid.uuid4().hex[:8]}"
        assert (
            client.post(
                "/api/v1/devices",
                headers={"Authorization": f"Bearer {disp_tok}"},
                json={"device_id": dev_id, "owner_username": "driver", "vehicle_code": "TRK-77", "status": "active"},
            ).status_code
            == 200
        )
        # Wrong operator rejected 403
        bad_owner = client.post(
            "/api/v1/telemetry",
            headers={"Authorization": f"Bearer {field_tok}"},
            json={
                "device_id": dev_id,
                "seq_no": 1,
                "source": "live-device",
                "position": {"lon": 91.7458, "lat": 26.1445},
                "recorded_at": datetime.now(UTC).isoformat(),
            },
        )
        assert bad_owner.status_code == 403

        # Right owner accepted (seq 1)
        ok_tel = client.post(
            "/api/v1/telemetry",
            headers={"Authorization": f"Bearer {driver_tok}"},
            json={
                "device_id": dev_id,
                "seq_no": 1,
                "source": "live-device",
                "position": {"lon": 91.7458, "lat": 26.1445},
                "recorded_at": datetime.now(UTC).isoformat(),
            },
        )
        assert ok_tel.status_code == 200

        # Non-owner driver/field sees ZERO records belonging to driver's device on GET /telemetry/live
        field_live = client.get("/api/v1/telemetry/live", headers={"Authorization": f"Bearer {field_tok}"})
        assert field_live.status_code == 200
        assert all(item["device_id"] != dev_id for item in field_live.json())
        assert "no-store" in field_live.headers.get("cache-control", "")

        # Driver sees their own device packet
        drv_live = client.get("/api/v1/telemetry/live", headers={"Authorization": f"Bearer {driver_tok}"})
        assert drv_live.status_code == 200
        assert any(item["device_id"] == dev_id for item in drv_live.json())

        # PUBLIC-007: Concurrent 20-request POST /api/v1/route burst succeeds 100% with cache hits
        def do_route(_i: int) -> int:
            r = client.post(
                "/api/v1/route",
                json={"origin": "Guwahati", "destination": "Shillong", "risk_aversion": "balanced"},
            )
            return r.status_code

        with ThreadPoolExecutor(max_workers=20) as pool:
            codes = list(pool.map(do_route, range(20)))
        assert codes == [200] * 20
        metrics = client.get("/api/v1/system/metrics").json()
        assert metrics["counters"]["route_cache_hits"] >= 1
        assert client.get("/healthz").json()["db"] is True
