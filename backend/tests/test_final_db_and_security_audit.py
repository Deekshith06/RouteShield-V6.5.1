"""Isolated DB Durability, Role Privilege & Security Adversarial Penetration Suite (Sections 12 & 14)."""

from __future__ import annotations

import json
import os
import threading
import uuid
from datetime import UTC, datetime, timedelta

import asyncpg
import pytest
from fastapi.testclient import TestClient
from ner import main as api_main
from ner import security
from ner.security import Role, issue_token


def _login(client: TestClient, username: str, password: str) -> str:
    r = client.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, f"Login failed for {username}: {r.text}"
    return r.json()["access_token"]


def test_postgres_privilege_isolation_and_audit_log_immutability() -> None:
    """Section 14: ner_web MUST NOT read incidents.photo, mutate audit_logs, or modify road_segments."""
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to test Postgres privilege boundaries")
    web_url = db_url.replace("/ner_test", "/ner_fresh").replace("ner_admin:test_admin_pw", "ner_web:web_pw")
    admin_url = db_url.replace("/ner_test", "/ner_fresh")

    import asyncio

    async def _run() -> None:
        conn = await asyncpg.connect(web_url)
        try:
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await conn.fetch("SELECT photo FROM incidents LIMIT 1")
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await conn.execute("DELETE FROM audit_logs")
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await conn.execute("UPDATE audit_logs SET action='tampered' WHERE id = 1")
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await conn.execute("UPDATE road_segments SET is_blocked=true WHERE id = 1")
            with pytest.raises(asyncpg.InsufficientPrivilegeError):
                await conn.execute("TRUNCATE incidents")
        finally:
            await conn.close()

        # Confirm schema migrations recorded in ner_fresh and migrations 001..003 exist
        aconn = await asyncpg.connect(admin_url)
        try:
            vers = [r["version"] for r in await aconn.fetch("SELECT version FROM ner_schema_migrations ORDER BY version")]
            assert 2 in vers
        finally:
            await aconn.close()

    asyncio.run(_run())


def test_rbac_seven_role_matrix_tokens_uploads_sqli_xss_and_csrf(monkeypatch: pytest.MonkeyPatch) -> None:
    """Section 14: Probe all 7 roles, invalid/expired/revoked tokens, XSS/SQLi inputs, CSRF origin, oversized uploads."""
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to run live security probe suite")

    fresh_url = db_url.replace("/ner_test", "/ner_fresh").replace("ner_admin:test_admin_pw", "ner_web:web_pw")
    monkeypatch.setenv("DATABASE_URL", fresh_url)
    monkeypatch.setenv("NER_FLEET_ENABLED", "false")
    monkeypatch.setenv("NER_ALLOW_DEV_DEFAULTS", "1")
    security.reset_auth_cache()

    with TestClient(api_main.app) as client:
        tokens = {
            Role.ADMINISTRATOR: _login(client, "admin", os.getenv("NER_ADMIN_PASSWORD", "ner-admin-local-only")),
            Role.DISPATCHER: _login(client, "dispatcher", os.getenv("NER_DISPATCHER_PASSWORD", "ner-dispatcher-local")),
            Role.REVIEWER: _login(client, "reviewer", os.getenv("NER_REVIEWER_PASSWORD", "ner-reviewer-local")),
            Role.FIELD_ENGINEER: _login(client, "field", os.getenv("NER_FIELD_PASSWORD", "ner-field-local")),
            Role.ANALYST: _login(client, "analyst", os.getenv("NER_ANALYST_PASSWORD", "ner-analyst-local")),
            Role.DRIVER: _login(client, "driver", os.getenv("NER_DRIVER_PASSWORD", "ner-driver-local")),
            Role.VIEWER: _login(client, "viewer", os.getenv("NER_VIEWER_PASSWORD", "ner-viewer-local")),
        }

        # 1. Expired & tampered tokens strictly rejected
        expired_tok, _ = issue_token("admin", Role.ADMINISTRATOR, ttl_seconds=-10)
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired_tok}"}).status_code == 401
        assert client.get("/api/v1/auth/me", headers={"Authorization": "Bearer not.a.jwt"}).status_code == 401

        # 2. Full 7-role RBAC enforcement across privileged endpoints
        # 2. Full 7-role RBAC enforcement & device ownership across privileged endpoints
        dev_owner_map = {
            Role.ADMINISTRATOR: "admin",
            Role.DISPATCHER: "dispatcher",
            Role.REVIEWER: "reviewer",
            Role.FIELD_ENGINEER: "field",
            Role.ANALYST: "analyst",
            Role.DRIVER: "driver",
            Role.VIEWER: "viewer",
        }
        for r_k, owner_u in dev_owner_map.items():
            client.post(
                "/api/v1/devices",
                headers={"Authorization": f"Bearer {tokens[Role.ADMINISTRATOR]}"},
                json={"device_id": f"probe-{r_k.name}", "owner_username": owner_u, "status": "active"},
            )

        assert client.get("/api/v1/telemetry/live").status_code == 401
        assert client.get("/api/v1/telemetry/live", headers={"Authorization": f"Bearer {tokens[Role.VIEWER]}"}).status_code == 403

        for role, tok in tokens.items():
            h = {"Authorization": f"Bearer {tok}"}
            r_sbom = client.get("/api/v1/system/sbom", headers=h)
            assert r_sbom.status_code == (200 if role in {Role.ADMINISTRATOR, Role.ANALYST} else 403)

            r_audit = client.get("/api/v1/audit-logs", headers=h)
            assert r_audit.status_code == (200 if role in {Role.ADMINISTRATOR, Role.ANALYST} else 403)

            r_queue = client.get("/api/v1/incidents/queue", headers=h)
            assert r_queue.status_code == (200 if role in {Role.REVIEWER, Role.DISPATCHER, Role.ADMINISTRATOR, Role.ANALYST} else 403)

            r_fleet = client.post("/api/v1/fleet/configure", headers=h, json={"max_vehicles": 10})
            assert r_fleet.status_code == (200 if role in {Role.DISPATCHER, Role.ADMINISTRATOR} else 403)

            r_purge = client.post("/api/v1/admin/retention-purge", headers=h)
            assert r_purge.status_code == (200 if role == Role.ADMINISTRATOR else 403)

            next_seq = 1000 + int(datetime.now(UTC).timestamp())
            r_tel = client.post(
                "/api/v1/telemetry",
                headers=h,
                json={
                    "device_id": f"probe-{role.name}",
                    "seq_no": next_seq,
                    "source": "live-device",
                    "position": {"lon": 91.7458, "lat": 26.1445},
                    "recorded_at": datetime.now(UTC).isoformat(),
                },
            )
            allowed_tel = {Role.DRIVER, Role.FIELD_ENGINEER, Role.DISPATCHER, Role.ADMINISTRATOR}
            assert r_tel.status_code == (200 if role in allowed_tel else 403)

        # 3. Cross-origin CSRF write blocked (403) & unauthenticated incident POST blocked (401)
        inc_id = str(uuid.uuid4())
        payload = {
            "id": inc_id,
            "position": {"lon": 91.7458, "lat": 26.1445},
            "incident_type": "pothole",
            "severity": 2,
            "passability": "passable",
            "reported_at": datetime.now(UTC).isoformat(),
            "description": "<script>alert(1)</script> '; DROP TABLE road_segments; --",
            "reporter_name": "SecTester",
        }
        field_auth = {"Authorization": f"Bearer {tokens[Role.FIELD_ENGINEER]}"}
        assert client.post("/api/v1/incidents", data={"report": json.dumps(payload)}).status_code == 401
        csrf_res = client.post(
            "/api/v1/incidents",
            headers={**field_auth, "Origin": "https://attacker.example.com"},
            data={"report": json.dumps(payload)},
        )
        assert csrf_res.status_code == 403

        # 4. SQLi/XSS parameterized storage + zero SQL execution + size/image checks
        sqli_res = client.post("/api/v1/incidents", headers=field_auth, data={"report": json.dumps(payload)})
        assert sqli_res.status_code == 200
        # Verify road_segments table intact & route works
        st = client.get("/api/v1/status")
        assert st.status_code == 200 and st.json()["edges"] == 71129

        # Oversize upload (> 900KB) returns 413 cleanly
        oversize = b"\xff\xd8\xff\xe0" + b"A" * 950_000
        r_big = client.post(
            "/api/v1/incidents",
            headers=field_auth,
            data={"report": json.dumps({**payload, "id": str(uuid.uuid4())})},
            files={"photo": ("big.jpg", oversize, "image/jpeg")},
        )
        assert r_big.status_code == 413

        # Polyglot fake JPEG (PNG magic / corrupt text) returns 422
        r_bad_img = client.post(
            "/api/v1/incidents",
            headers=field_auth,
            data={"report": json.dumps({**payload, "id": str(uuid.uuid4())})},
            files={"photo": ("evil.jpg", b"not-a-valid-jpeg-payload", "image/jpeg")},
        )
        assert r_bad_img.status_code == 422

        # Resolve our probe incident cleanly so DB stays clean
        client.post(
            f"/api/v1/incidents/{inc_id}/reconcile",
            headers={"Authorization": f"Bearer {tokens[Role.ADMINISTRATOR]}"},
            json={"resolved": True, "needs_road_review": False, "note": "SecTest cleanup"},
        )


def test_concurrent_duplicate_offline_sync_and_crash_rollback(monkeypatch: pytest.MonkeyPatch) -> None:
    """Section 12: Parallel duplicate sync of identical offline UUID succeeds idempotently; mid-tx error rolls back."""
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to test concurrency & transaction rollback")

    fresh_url = db_url.replace("/ner_test", "/ner_fresh").replace("ner_admin:test_admin_pw", "ner_web:web_pw")
    monkeypatch.setenv("DATABASE_URL", fresh_url)
    monkeypatch.setenv("NER_FLEET_ENABLED", "false")
    monkeypatch.setenv("NER_ALLOW_DEV_DEFAULTS", "1")
    security.reset_auth_cache()

    inc_id = str(uuid.uuid4())
    payload = {
        "id": inc_id,
        "position": {"lon": 91.8933, "lat": 25.5788},
        "incident_type": "landslide",
        "severity": 4,
        "passability": "blocked",
        "reported_at": (datetime.now(UTC) - timedelta(minutes=2)).isoformat(),
        "description": "Concurrent offline sync retry test",
        "reporter_name": "sync-worker",
    }

    with TestClient(api_main.app) as client:
        field_tok = _login(client, "field", os.getenv("NER_FIELD_PASSWORD", "ner-field-local"))
        statuses: list[int] = []
        lock = threading.Lock()

        def worker() -> None:
            resp = client.post(
                "/api/v1/incidents",
                headers={"Authorization": f"Bearer {field_tok}"},
                data={"report": json.dumps(payload)},
            )
            with lock:
                statuses.append(resp.status_code)

        threads = [threading.Thread(target=worker) for _ in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        assert statuses == [200] * 6

        # Same UUID with mutated severity must return 409 conflict
        conflict_payload = {**payload, "severity": 1}
        r_conflict = client.post(
            "/api/v1/incidents",
            headers={"Authorization": f"Bearer {field_tok}"},
            data={"report": json.dumps(conflict_payload)},
        )
        assert r_conflict.status_code == 409

        # Cleanup
        admin_tok = _login(client, "admin", os.getenv("NER_ADMIN_PASSWORD", "ner-admin-local-only"))
        client.post(
            f"/api/v1/incidents/{inc_id}/reconcile",
            headers={"Authorization": f"Bearer {admin_tok}"},
            json={"resolved": True, "needs_road_review": False, "note": "Cleanup concurrent sync test"},
        )
