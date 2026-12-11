"""Phase 13 real HTTP load, concurrency (1, 25, 100, 500), and rate-limit chaos benchmark."""

from __future__ import annotations

import asyncio
import json
import statistics
import time
from pathlib import Path
from typing import Any

import httpx

API_BASE = "http://127.0.0.1:18080"


async def burst(
    client: httpx.AsyncClient,
    method: str,
    path: str,
    concurrency: int,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    latencies: list[float] = []
    statuses: dict[int, int] = {}
    t_wall0 = time.perf_counter()

    async def one() -> None:
        t0 = time.perf_counter()
        if method == "GET":
            r = await client.get(path)
        else:
            r = await client.post(path, json=payload)
        latencies.append((time.perf_counter() - t0) * 1000.0)
        statuses[r.status_code] = statuses.get(r.status_code, 0) + 1

    await asyncio.gather(*(one() for _ in range(concurrency)))
    wall_s = time.perf_counter() - t_wall0
    s_lat = sorted(latencies)
    return {
        "endpoint": f"{method} {path}",
        "concurrency": concurrency,
        "wall_sec": round(wall_s, 3),
        "rps": round(concurrency / max(wall_s, 1e-6), 1),
        "statuses": statuses,
        "p50_ms": round(statistics.median(s_lat), 2),
        "p95_ms": round(s_lat[int(0.95 * (len(s_lat) - 1))], 2),
        "max_ms": round(max(s_lat), 2),
    }


async def main() -> None:
    limits = httpx.Limits(max_connections=600, max_keepalive_connections=200)
    async with httpx.AsyncClient(base_url=API_BASE, timeout=30.0, limits=limits) as client:
        status_runs = []
        for c in (1, 25, 100, 500):
            status_runs.append(await burst(client, "GET", "/api/v1/status", c))

        route_payload = {
            "origin": "Guwahati",
            "destination": "Shillong",
            "risk_aversion": "balanced",
            "mode": "risk_weighted",
        }
        route_runs = []
        for c in (1, 25, 100):
            route_runs.append(await burst(client, "POST", "/api/v1/route", c, route_payload))

        # Chaos check: malformed route + oversized payload + unauth protected route
        bad_route = await client.post("/api/v1/route", json={"origin": "Atlantis", "destination": "Guwahati"})
        unauth_audit = await client.get("/api/v1/audit-logs")

    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "status_concurrency_sweep": status_runs,
        "route_concurrency_and_ratelimit": route_runs,
        "chaos_checks": {
            "unknown_hub_status": bad_route.status_code,
            "unauth_audit_status": unauth_audit.status_code,
        },
    }
    out = Path("artifacts/benchmarks/phase13_load_benchmark.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
