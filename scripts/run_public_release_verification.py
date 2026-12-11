#!/usr/bin/env python3
"""Live multi-endpoint load, security probe, differential parity & Playwright orchestration (Stages 6/12/13)."""

from __future__ import annotations

import asyncio
import json
import os
import statistics
import subprocess
import time
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parents[1]
PORT = 18080
BASE_URL = f"http://127.0.0.1:{PORT}"
OUT_DIR = ROOT / "artifacts" / "public-release" / "verification"


async def burst(
    client: httpx.AsyncClient,
    method: str,
    path: str,
    concurrency: int,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    latencies: list[float] = []
    statuses: dict[int, int] = {}
    t0_wall = time.perf_counter()

    async def one() -> None:
        t0 = time.perf_counter()
        if method == "GET":
            r = await client.get(path)
        else:
            r = await client.post(path, json=payload)
        latencies.append((time.perf_counter() - t0) * 1000.0)
        statuses[r.status_code] = statuses.get(r.status_code, 0) + 1

    await asyncio.gather(*(one() for _ in range(concurrency)))
    wall = time.perf_counter() - t0_wall
    s_lat = sorted(latencies)
    return {
        "endpoint": f"{method} {path}",
        "concurrency": concurrency,
        "wall_sec": round(wall, 3),
        "rps": round(concurrency / max(wall, 1e-6), 1),
        "statuses": statuses,
        "p50_ms": round(statistics.median(s_lat), 2),
        "p95_ms": round(s_lat[int(0.95 * (len(s_lat) - 1))], 2),
        "max_ms": round(max(s_lat), 2),
    }


async def run_benchmarks() -> dict[str, Any]:
    limits = httpx.Limits(max_connections=300, max_keepalive_connections=100)
    async with httpx.AsyncClient(base_url=BASE_URL, timeout=30.0, limits=limits) as client:
        for _ in range(30):
            try:
                r = await client.get("/healthz")
                if r.status_code == 200 and r.json().get("db"):
                    break
            except httpx.HTTPError:
                pass
            await asyncio.sleep(0.5)
        else:
            raise RuntimeError("Live Uvicorn server failed healthcheck startup")

        route_payload = {
            "origin": "Guwahati",
            "destination": "Shillong",
            "risk_aversion": "balanced",
            "mode": "risk_weighted",
        }
        results = {
            "healthz": (await client.get("/healthz")).json(),
            "status_c100": await burst(client, "GET", "/api/v1/status", 100),
            "route_c50": await burst(client, "POST", "/api/v1/route", 50, route_payload),
            "route_c100": await burst(client, "POST", "/api/v1/route", 100, route_payload),
            "tiles_c100": await burst(client, "GET", "/api/v1/tiles/7/96/54.pbf", 100),
            "offline_graph_c20": await burst(client, "GET", "/api/v1/offline-graph?region=sikkim", 20),
            "security_probes": {
                "telemetry_live_unauth": (await client.get("/api/v1/telemetry/live")).status_code,
                "incidents_post_unauth": (await client.post("/api/v1/incidents", data={"report": "{}"})).status_code,
                "audit_logs_unauth": (await client.get("/api/v1/audit-logs")).status_code,
                "healthz_headers": dict((await client.get("/healthz")).headers),
            },
            "metrics": (await client.get("/api/v1/system/metrics")).json(),
        }
    return results


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    db_url = os.getenv("NER_FRESH_DATABASE_URL", "postgresql://ner_web:web_pw@127.0.0.1:55432/ner_fresh")
    env = {
        **os.environ,
        "DATABASE_URL": db_url,
        "NER_ENV": "development",
        "NER_ALLOW_DEV_DEFAULTS": "1",
        "NER_FLEET_ENABLED": "true",
        "NER_SESSION_SECRET": "verify-public-release-0123456789abcdef0123456789",
        "NER_PUBLIC_ORIGIN": "http://127.0.0.1:18100",
        "NER_ROUTE_RATE_LIMIT": "400",
        "NER_READ_RATE_LIMIT": "600",
        "NER_TILE_RATE_LIMIT": "800",
        "NER_PACK_RATE_LIMIT": "100",
        "PYTHONPATH": str(ROOT / "backend"),
    }
    log_file = (OUT_DIR / "uvicorn_live.log").open("w", encoding="utf-8")
    proc = subprocess.Popen(
        [
            str(ROOT / "backend" / ".venv" / "bin" / "uvicorn"),
            "ner.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(PORT),
            "--timeout-keep-alive",
            "30",
            "--backlog",
            "1024",
        ],
        cwd=str(ROOT),
        env=env,
        stdout=log_file,
        stderr=subprocess.STDOUT,
    )
    try:
        bench = asyncio.run(run_benchmarks())
        (OUT_DIR / "live_load_and_security.json").write_text(json.dumps(bench, indent=2), encoding="utf-8")

        assert bench["route_c50"]["statuses"].get(200, 0) == 50, bench["route_c50"]
        assert bench["route_c100"]["statuses"].get(200, 0) == 100, bench["route_c100"]
        assert bench["tiles_c100"]["statuses"].get(200, 0) == 100, bench["tiles_c100"]
        assert bench["offline_graph_c20"]["statuses"].get(200, 0) == 20, bench["offline_graph_c20"]
        assert bench["security_probes"]["telemetry_live_unauth"] == 401
        assert bench["security_probes"]["incidents_post_unauth"] == 401
        assert bench["security_probes"]["audit_logs_unauth"] == 401

        pw = subprocess.run(
            ["node", str(ROOT / "scripts" / "run_phase13_playwright.mjs")],
            cwd=str(ROOT),
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        (OUT_DIR / "playwright_stdout.log").write_text(pw.stdout + "\n" + pw.stderr, encoding="utf-8")
        if pw.returncode != 0:
            raise RuntimeError(f"Playwright suite failed ({pw.returncode}): {pw.stdout}\n{pw.stderr}")
        print(json.dumps({"load": bench["route_c50"], "c100": bench["route_c100"], "tiles": bench["tiles_c100"]}, indent=2))
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        log_file.close()


if __name__ == "__main__":
    main()
