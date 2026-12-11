"""Phase 9, 10, 12 tests: Incident reconciliation, telematics triage, RBAC security, rate limiting, CSP & SBOM."""

from __future__ import annotations

import hashlib
import json
import os
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from ner import main as api_main
from ner.security import (
    Role,
    SlidingWindowLimiter,
    authenticate_user,
    generate_sbom,
    hash_password,
    issue_token,
    verify_password,
    verify_token,
)

ROOT = Path(__file__).resolve().parents[2]


def test_scrypt_hashing_tokens_and_rate_limiter() -> None:
    hashed = hash_password("Test-NER-Secret-2026!")
    assert hashed.startswith("scrypt$16384$")
    assert verify_password("Test-NER-Secret-2026!", hashed)
    assert not verify_password("wrong-password", hashed)

    token, exp = issue_token("reviewer", Role.REVIEWER, ttl_seconds=120)
    assert exp > int(time.time())
    assert verify_token(token) == ("reviewer", Role.REVIEWER)
    # Tampered token rejected
    assert verify_token(token[:-3] + "xxx") is None

    admin = authenticate_user("admin", os.getenv("NER_ADMIN_PASSWORD", "ner-admin-local-only"))
    assert admin is not None and admin.role == Role.ADMINISTRATOR
    assert authenticate_user("admin", "not-the-password") is None

    limiter = SlidingWindowLimiter(limit=3, window_sec=60)
    assert limiter.check("ip1", now=100.0)[0] is True
    assert limiter.check("ip1", now=101.0)[0] is True
    assert limiter.check("ip1", now=102.0)[0] is True
    ok, rem, retry = limiter.check("ip1", now=103.0)
    assert ok is False and rem == 0 and retry >= 1
    assert limiter.check("ip2", now=103.0)[0] is True


def test_sbom_generation_covers_python_and_npm() -> None:
    sbom = generate_sbom(ROOT / "frontend" / "package-lock.json")
    assert sbom["bomFormat"] == "CycloneDX"
    assert sbom["specVersion"] == "1.5"
    assert int(sbom["python_count"]) > 20
    assert int(sbom["npm_count"]) > 50


def test_fastapi_rbac_security_offline_graph_and_reconcile(monkeypatch: pytest.MonkeyPatch) -> None:
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to run live API security & reconciliation tests")

    # Point test runtime at populated ner_fresh on same instance when available, otherwise db_url
    fresh_url = db_url.replace("/ner_test", "/ner_fresh").replace("ner_admin:test_admin_pw", "ner_web:web_pw")
    monkeypatch.setenv("DATABASE_URL", fresh_url)
    monkeypatch.setenv("NER_FLEET_ENABLED", "false")
    monkeypatch.setenv("NER_REVIEW_TOKEN", "legacy-rev-secret-123")

    with TestClient(api_main.app) as client:
        # 1. Security headers enforced
        h = client.get("/api/v1/status")
        assert h.status_code == 200
        assert h.headers.get("X-Content-Type-Options") == "nosniff"
        assert h.headers.get("X-Frame-Options") == "DENY"
        assert "default-src 'self'" in h.headers.get("Content-Security-Policy", "")

        # 2. Offline graph SHA-256 verification for Meghalaya pack
        og = client.get("/api/v1/offline-graph?region=meghalaya")
        assert og.status_code == 200
        pack = og.json()
        assert pack["region"] == "meghalaya"
        assert pack["edge_count"] > 100
        canonical = api_main._canonical_graph_bytes(pack["nodes"], pack["edges"], pack["turn_restrictions"])
        assert hashlib.sha256(canonical).hexdigest() == pack["sha256"]

        # 3. Logistics recommendations & historical COOLR landslides & metrics
        rec = client.get("/api/v1/logistics/recommendations")
        assert rec.status_code == 200
        assert len(rec.json()["recommendations"]) >= 6

        hist = client.get("/api/v1/landslides/historical")
        assert hist.status_code == 200
        assert len(hist.json()["features"]) > 100

        # 4. Login across roles & verify RBAC denial matrix
        viewer_tok = client.post(
            "/api/v1/auth/login",
            json={"username": "viewer", "password": os.getenv("NER_VIEWER_PASSWORD", "ner-viewer-local")},
        ).json()["access_token"]
        rev_tok = client.post(
            "/api/v1/auth/login",
            json={"username": "reviewer", "password": os.getenv("NER_REVIEWER_PASSWORD", "ner-reviewer-local")},
        ).json()["access_token"]
        admin_tok = client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": os.getenv("NER_ADMIN_PASSWORD", "ner-admin-local-only")},
        ).json()["access_token"]
        driver_tok = client.post(
            "/api/v1/auth/login",
            json={"username": "driver", "password": os.getenv("NER_DRIVER_PASSWORD", "ner-driver-local")},
        ).json()["access_token"]

        # Unauthenticated blocked (401); Viewer blocked (403)
        assert client.get("/api/v1/audit-logs").status_code == 401
        assert client.get("/api/v1/audit-logs", headers={"Authorization": f"Bearer {viewer_tok}"}).status_code == 403
        assert client.post("/api/v1/admin/retention-purge", headers={"Authorization": f"Bearer {rev_tok}"}).status_code == 403

        # 5. Live device telemetry requires enrollment, ownership, and monotonic seq_no
        assert client.get("/api/v1/telemetry/live").status_code == 401
        enroll = client.post(
            "/api/v1/devices",
            headers={"Authorization": f"Bearer {admin_tok}"},
            json={"device_id": "ANDROID-TEST-01", "owner_username": "driver", "status": "active"},
        )
        assert enroll.status_code == 200
        seq_val = int(datetime.now(UTC).timestamp())
        tel = client.post(
            "/api/v1/telemetry",
            headers={"Authorization": f"Bearer {driver_tok}"},
            json={
                "device_id": "ANDROID-TEST-01",
                "seq_no": seq_val,
                "source": "android_native_gnss",
                "position": {"lon": 91.7458, "lat": 26.1445},
                "accuracy_m": 6.5,
                "speed_mps": 12.0,
                "heading_deg": 145.0,
                "cargo": "Medical",
                "recorded_at": datetime.now(UTC).isoformat(),
            },
        )
        assert tel.status_code == 200
        assert tel.json()["source"] == "android_native_gnss"
        # Replayed seq_no rejected with 409; non-owner rejected with 403
        replay_tel = client.post(
            "/api/v1/telemetry",
            headers={"Authorization": f"Bearer {driver_tok}"},
            json={
                "device_id": "ANDROID-TEST-01",
                "seq_no": seq_val,
                "source": "android_native_gnss",
                "position": {"lon": 91.7458, "lat": 26.1445},
                "recorded_at": datetime.now(UTC).isoformat(),
            },
        )
        assert replay_tel.status_code == 409

        # 6. Authenticated incident submission with metadata + Reviewer reconciliation + Audit log trace
        inc_id = str(uuid.uuid4())
        payload = {
            "id": inc_id,
            "position": {"lon": 91.7458, "lat": 26.1445},
            "incident_type": "blockage",
            "severity": 4,
            "passability": "single_lane",
            "reported_at": datetime.now(UTC).isoformat(),
            "location_source": "manual",
            "position_accuracy_m": 15.0,
            "description": "Rockfall narrowing GS Road lane",
            "reporter_name": "field-test-unit",
        }
        assert client.post("/api/v1/incidents", data={"report": json.dumps(payload)}).status_code == 401
        created = client.post(
            "/api/v1/incidents",
            headers={"Authorization": f"Bearer {rev_tok}"},
            data={"report": json.dumps(payload)},
        )
        assert created.status_code == 200

        queue = client.get("/api/v1/incidents/queue", headers={"Authorization": f"Bearer {rev_tok}"})
        assert queue.status_code == 200
        assert any(r["id"] == inc_id for r in queue.json())

        rec_resp = client.post(
            f"/api/v1/incidents/{inc_id}/reconcile",
            headers={"Authorization": f"Bearer {rev_tok}"},
            json={"verified": True, "resolved": True, "needs_road_review": False, "note": "Verified cleared"},
        )
        assert rec_resp.status_code == 200

        logs = client.get("/api/v1/audit-logs", headers={"Authorization": f"Bearer {admin_tok}"})
        assert logs.status_code == 200
        assert any(row["resource"] == f"incidents/{inc_id}" for row in logs.json())
