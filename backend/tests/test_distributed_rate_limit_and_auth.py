"""Section 5 & Section 7 verification: distributed multi-worker rate limiting, auth resilience, & GeoJSON boundaries."""

from __future__ import annotations

import asyncio
import os
import resource
import socket
import subprocess
import sys
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import asyncpg
import httpx
import pytest
from fastapi.testclient import TestClient
from ner import main as api_main
from ner import security


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _fresh_db_url() -> str | None:
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        return None
    return db_url.replace("/ner_test", "/ner_fresh").replace("ner_admin:test_admin_pw", "ner_web:web_pw")


def _admin_db_url() -> str | None:
    db_url = os.getenv("NER_TEST_DATABASE_URL")
    if not db_url:
        return None
    return db_url.replace("/ner_test", "/ner_fresh")


def test_distributed_rate_limit_and_sessions_across_multi_worker_uvicorn(tmp_path: Path) -> None:
    """Launch real uvicorn --workers 2; verify PostgreSQL shared rate limit & immediate revocation across workers."""
    web_url = _fresh_db_url()
    admin_url = _admin_db_url()
    if not web_url or not admin_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to test multi-worker uvicorn")

    port = _free_port()
    env = os.environ.copy()
    env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
    env["DATABASE_URL"] = web_url
    env["NER_ENV"] = "development"
    env["NER_ALLOW_DEV_DEFAULTS"] = "1"
    env["NER_FLEET_ENABLED"] = "false"
    env["NER_SESSION_SECRET"] = "multiworker-primary-0123456789abcdef0123456789"
    env["NER_TRUSTED_PROXIES"] = "127.0.0.1/32"
    env["NER_AUTH_RATE_LIMIT"] = "4"
    client_tag = f"198.51.100.{port % 200 + 20}"

    # Reset auth rate bucket cleanly first
    async def _clear_bucket() -> None:
        conn = await asyncpg.connect(admin_url)
        try:
            await conn.execute("DELETE FROM public.rate_limit_buckets WHERE bucket_key = $1", f"auth:{client_tag}")
        finally:
            await conn.close()

    asyncio.run(_clear_bucket())

    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "ner.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--workers",
            "2",
            "--log-level",
            "warning",
        ],
        cwd=str(Path(__file__).resolve().parents[1]),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        base = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 25.0
        while time.monotonic() < deadline:
            try:
                r = httpx.get(f"{base}/healthz", timeout=1.0)
                if r.status_code == 200 and r.json().get("db") is True:
                    break
            except httpx.HTTPError:
                time.sleep(0.25)
        else:
            raise AssertionError("Multi-worker uvicorn did not become healthy")

        admin_pw = os.getenv("NER_ADMIN_PASSWORD", "ner-admin-local-only")
        driver_pw = os.getenv("NER_DRIVER_PASSWORD", "ner-driver-local")

        # 4 attempts spread across two worker processes hit shared limit; 5th MUST return 429 regardless of worker!
        login_resps = []
        for i in range(6):
            resp = httpx.post(
                f"{base}/api/v1/auth/login",
                headers={"X-Forwarded-For": client_tag},
                json={"username": "driver" if i == 0 else "nobody", "password": driver_pw if i == 0 else "wrong-pw"},
                timeout=10.0,
            )
            login_resps.append(resp)

        assert login_resps[0].status_code == 200
        tok = login_resps[0].json()["access_token"]
        codes = [r.status_code for r in login_resps]
        assert codes[:4].count(429) == 0
        assert codes[4] == 429 and codes[5] == 429
        assert "retry-after" in login_resps[4].headers

        # Verify session valid across multiple GETs (hitting different worker processes)
        for _ in range(6):
            me = httpx.get(f"{base}/api/v1/auth/me", headers={"Authorization": f"Bearer {tok}"}, timeout=5.0)
            assert me.status_code == 200 and me.json()["username"] == "driver"

        # Logout on one worker MUST immediately invalidate across all workers
        out = httpx.post(f"{base}/api/v1/auth/logout", headers={"Authorization": f"Bearer {tok}"}, timeout=5.0)
        assert out.status_code == 200
        for _ in range(6):
            me_after = httpx.get(f"{base}/api/v1/auth/me", headers={"Authorization": f"Bearer {tok}"}, timeout=5.0)
            assert me_after.status_code == 401

        # Clean up rate limit bucket so admin login succeeds below
        asyncio.run(_clear_bucket())

        # Concurrent requests + logout race: zero 500s (use distinct synthetic client IP so auth limit is isolated)
        race_ip = f"198.51.101.{port % 200 + 20}"
        race_login = httpx.post(
            f"{base}/api/v1/auth/login",
            headers={"X-Forwarded-For": race_ip},
            json={"username": "viewer", "password": os.getenv("NER_VIEWER_PASSWORD", "ner-viewer-local")},
            timeout=10.0,
        )
        assert race_login.status_code == 200
        race_tok = race_login.json()["access_token"]

        def _hit(i: int) -> int:
            if i == 5:
                return httpx.post(
                    f"{base}/api/v1/auth/logout",
                    headers={"Authorization": f"Bearer {race_tok}", "X-Forwarded-For": race_ip},
                    timeout=5.0,
                ).status_code
            return httpx.get(
                f"{base}/api/v1/auth/me",
                headers={"Authorization": f"Bearer {race_tok}", "X-Forwarded-For": race_ip},
                timeout=5.0,
            ).status_code

        with ThreadPoolExecutor(max_workers=10) as pool:
            race_codes = list(pool.map(_hit, range(12)))
        assert all(c in {200, 401} for c in race_codes), race_codes

        # Also check self-hosted simplified GeoJSON district boundaries endpoint
        b_resp = httpx.get(f"{base}/api/v1/boundaries/districts", timeout=10.0)
        assert b_resp.status_code == 200
        geo = b_resp.json()
        assert geo["type"] == "FeatureCollection"
        assert len(geo["features"]) == 123
        assert "application/json" in b_resp.headers["content-type"]

        # Re-check admin status endpoint works cleanly
        adm = httpx.post(
            f"{base}/api/v1/auth/login",
            headers={"X-Forwarded-For": race_ip},
            json={"username": "admin", "password": admin_pw},
            timeout=10.0,
        )
        assert adm.status_code == 200
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
        asyncio.run(_clear_bucket())


def test_role_change_expired_token_secret_rotation_and_db_outage_fail_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify mid-session role change invalidation, expired token 401, key rotation cutover, & DB outage fail-closed."""
    fresh_url = _fresh_db_url()
    if not fresh_url:
        pytest.skip("Set NER_TEST_DATABASE_URL to test auth resilience")

    monkeypatch.setenv("DATABASE_URL", fresh_url)
    monkeypatch.setenv("NER_FLEET_ENABLED", "false")
    monkeypatch.setenv("NER_ALLOW_DEV_DEFAULTS", "1")
    monkeypatch.setenv("NER_SESSION_SECRET", f"key-v1-{uuid.uuid4().hex}")
    security.reset_auth_cache()

    with TestClient(api_main.app) as client:
        admin_tok = client.post(
            "/api/v1/auth/login",
            json={"username": "admin", "password": os.getenv("NER_ADMIN_PASSWORD", "ner-admin-local-only")},
        ).json()["access_token"]
        analyst_tok = client.post(
            "/api/v1/auth/login",
            json={"username": "analyst", "password": os.getenv("NER_ANALYST_PASSWORD", "ner-analyst-local")},
        ).json()["access_token"]

        # Admin demotes analyst -> Viewer mid-session (token_version increments & old sessions revoked)
        demote = client.post(
            "/api/v1/users/analyst/status",
            headers={"Authorization": f"Bearer {admin_tok}"},
            json={"role": "Viewer"},
        )
        assert demote.status_code == 200 and demote.json()["role"] == "Viewer"
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {analyst_tok}"}).status_code == 401

        # Re-login picks up new role
        relogin = client.post(
            "/api/v1/auth/login",
            json={"username": "analyst", "password": os.getenv("NER_ANALYST_PASSWORD", "ner-analyst-local")},
        )
        assert relogin.status_code == 200 and relogin.json()["role"] == "Viewer"
        # Restore role cleanly
        restore = client.post(
            "/api/v1/users/analyst/status",
            headers={"Authorization": f"Bearer {admin_tok}"},
            json={"role": "Analyst"},
        )
        assert restore.status_code == 200

        # Expired token must fail 401 cleanly
        expired_tok, _exp = security.issue_token("driver", security.Role.DRIVER, ttl_seconds=-30)
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired_tok}"}).status_code == 401

        # Key rotation drop: remove old secret -> old token rejected 401
        monkeypatch.setenv("NER_SESSION_SECRET", f"key-v2-{uuid.uuid4().hex}")
        monkeypatch.delenv("NER_SESSION_SECRETS", raising=False)
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {admin_tok}"}).status_code == 401

        # DB outage during verify_token_db MUST fail closed cleanly (exception -> never authenticates)
        valid_v2_tok, _ = security.issue_token("driver", security.Role.DRIVER)

        class BrokenPool:
            def acquire(self):
                raise asyncpg.CannotConnectNowError("simulated outage")

        with pytest.raises(asyncpg.PostgresError):
            asyncio.run(security.verify_token_db(BrokenPool(), valid_v2_tok))  # type: ignore[arg-type]


def test_production_scrypt_n131072_concurrency_bounded(monkeypatch: pytest.MonkeyPatch) -> None:
    """Measure parallel scrypt (N=131072, maxmem=256MiB) verification concurrency and verify RSS stays bounded."""
    monkeypatch.setenv("NER_ENV", "production")
    monkeypatch.setenv("NER_SESSION_SECRET", f"prod-bench-{uuid.uuid4().hex}")
    pw = f"bench-{uuid.uuid4().hex}"
    hashed = security.hash_password(pw)
    assert hashed.startswith(f"scrypt${security.PROD_SCRYPT_N}$")

    rss_before = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    started = time.perf_counter()
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: security.verify_password(pw, hashed), range(4)))
    elapsed = time.perf_counter() - started
    rss_after = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    assert results == [True, True, True, True]
    assert elapsed < 5.0
    # 4 concurrent scrypt verifications with N=131072 (~128 MiB each) stay well under 1.2 GB delta
    rss_delta_mb = max(0.0, (rss_after - rss_before) / (1024 * 1024 if sys.platform == "darwin" else 1024))
    assert rss_delta_mb < 1200.0
