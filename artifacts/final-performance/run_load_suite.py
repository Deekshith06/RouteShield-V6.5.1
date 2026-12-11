"""Isolated Performance, Spike, WebSocket & Scenario H/I Resilience Suite (Sections 15 & 16)."""

from __future__ import annotations

import asyncio
import json
import statistics
import subprocess
import sys
import time
from pathlib import Path

import httpx
import websockets

ROOT = Path(__file__).resolve().parents[2]
BASE = "http://127.0.0.1:8000"
WS_URL = "ws://127.0.0.1:8000/ws/telematics"


def _pct(vals: list[float], p: float) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    idx = min(len(s) - 1, int(round((p / 100.0) * (len(s) - 1))))
    return round(s[idx], 2)


async def bench_endpoint(
    client: httpx.AsyncClient,
    method: str,
    path: str,
    total_reqs: int,
    concurrency: int,
    json_body: dict | None = None,
) -> dict:
    sem = asyncio.Semaphore(concurrency)
    latencies: list[float] = []
    codes: dict[int, int] = {}

    async def one() -> None:
        async with sem:
            t0 = time.perf_counter()
            try:
                r = await client.request(method, path, json=json_body)
                codes[r.status_code] = codes.get(r.status_code, 0) + 1
            except Exception:
                codes[-1] = codes.get(-1, 0) + 1
            finally:
                latencies.append((time.perf_counter() - t0) * 1000.0)

    t_start = time.perf_counter()
    await asyncio.gather(*(one() for _ in range(total_reqs)))
    dur = max(1e-6, time.perf_counter() - t_start)
    return {
        "endpoint": f"{method} {path}",
        "total_reqs": total_reqs,
        "concurrency": concurrency,
        "duration_s": round(dur, 3),
        "rps": round(total_reqs / dur, 2),
        "status_counts": codes,
        "p50_ms": _pct(latencies, 50),
        "p95_ms": _pct(latencies, 95),
        "p99_ms": _pct(latencies, 99),
        "mean_ms": round(statistics.fmean(latencies), 2) if latencies else 0.0,
    }


async def bench_websockets(n_clients: int = 80) -> dict:
    connected = 0
    received = 0
    errors = 0

    async def ws_client() -> None:
        nonlocal connected, received, errors
        try:
            async with websockets.connect(WS_URL, open_timeout=5, close_timeout=2) as ws:
                connected += 1
                msg = await asyncio.wait_for(ws.recv(), timeout=5)
                if msg:
                    received += 1
        except Exception:
            errors += 1

    t0 = time.perf_counter()
    await asyncio.gather(*(ws_client() for _ in range(n_clients)))
    return {
        "ws_clients": n_clients,
        "connected": connected,
        "received_frame": received,
        "errors": errors,
        "duration_s": round(time.perf_counter() - t0, 3),
    }


async def main() -> None:
    limits = httpx.Limits(max_connections=1200, max_keepalive_connections=300)
    async with httpx.AsyncClient(base_url=BASE, limits=limits, timeout=20.0) as client:
        # Cold warmup + initial route
        t0 = time.perf_counter()
        r0 = await client.get("/api/v1/status")
        status_cold_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        assert r0.status_code == 200

        t1 = time.perf_counter()
        rr0 = await client.post("/api/v1/route", json={"origin": "Guwahati", "destination": "Imphal", "mode": "risk_weighted"})
        route_cold_ms = round((time.perf_counter() - t1) * 1000.0, 2)
        assert rr0.status_code == 200

        results = {
            "cold_status_ms": status_cold_ms,
            "cold_route_ms": route_cold_ms,
            "status_c50": await bench_endpoint(client, "GET", "/api/v1/status", 250, 50),
            "status_c500": await bench_endpoint(client, "GET", "/api/v1/status", 1000, 500),
            "status_spike_c1000": await bench_endpoint(client, "GET", "/api/v1/status", 1000, 1000),
            "route_c50": await bench_endpoint(
                client,
                "POST",
                "/api/v1/route",
                100,
                50,
                {"origin": "Guwahati", "destination": "Shillong", "mode": "risk_weighted"},
            ),
            "tiles_c100": await bench_endpoint(client, "GET", "/api/v1/tiles/7/96/54.pbf", 200, 100),
            "offline_graph_sikkim_c20": await bench_endpoint(
                client, "GET", "/api/v1/offline-graph?region=sikkim", 40, 20
            ),
            "incidents_c100": await bench_endpoint(client, "GET", "/api/v1/incidents", 200, 100),
            "websockets_80": await bench_websockets(80),
        }

        # Verify clean post-spike recovery
        post = await client.get("/api/v1/status")
        results["post_spike_recovery_ok"] = post.status_code == 200
        # Scenario E: 250mm simulated monsoon rain route benchmark
        t2 = time.perf_counter()
        scen = await client.post(
            "/api/v1/route",
            json={
                "origin": "Guwahati",
                "destination": "Shillong",
                "mode": "risk_weighted",
                "simulation_rain_mm": 200,
            },
        )
        results["scenario_200mm_status"] = scen.status_code
        results["scenario_200mm_ms"] = round((time.perf_counter() - t2) * 1000.0, 2)

    out_path = ROOT / "artifacts" / "final-performance" / "load_results.json"
    out_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
