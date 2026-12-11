#!/usr/bin/env python3
"""Section 10: Diverse Mixed-Workload Load, Cold/Warm Cache-Miss & Saturation Benchmark."""

from __future__ import annotations

import asyncio
import json
import os
import secrets
import statistics
import subprocess
import sys
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "artifacts" / "public-release" / "verification"
PORT = int(os.getenv("NER_BENCH_PORT", "18105"))
BASE = f"http://127.0.0.1:{PORT}"

CORRIDORS = [
    ("Guwahati", "Imphal", "balanced", "risk_weighted", None),
    ("Guwahati", "Shillong", "maximum_safety", "essential_commodity", 90),
    ("Silchar", "Aizawl", "low", "fastest", None),
    ("Dimapur", "Kohima", "balanced", "emergency", 140),
    ("Agartala", "Silchar", "maximum_safety", "risk_weighted", None),
    ("Gangtok", "Guwahati", "balanced", "shortest", None),
    ("Itanagar", "Dibrugarh", "low", "vehicle_restricted", 60),
    ("Shillong", "Agartala", "balanced", "essential_commodity", None),
]


def _percentile(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, round((len(sorted_vals) - 1) * p)))
    return round(sorted_vals[idx], 2)


async def _measure_route_batch(
    client: httpx.AsyncClient,
    concurrency: int,
    payloads: list[dict[str, object]],
    *,
    tag: str,
) -> dict[str, object]:
    sem = asyncio.Semaphore(concurrency)
    latencies: list[float] = []
    statuses: dict[int, int] = {}

    async def one(idx: int) -> None:
        payload = payloads[idx % len(payloads)]
        async with sem:
            t0 = time.perf_counter()
            try:
                resp = await client.post("/api/v1/route", json=payload)
                code = resp.status_code
            except httpx.HTTPError:
                code = 0
            latencies.append((time.perf_counter() - t0) * 1000)
            statuses[code] = statuses.get(code, 0) + 1

    wall0 = time.perf_counter()
    await asyncio.gather(*(one(i) for i in range(len(payloads))))
    wall_s = time.perf_counter() - wall0
    latencies.sort()
    return {
        "tag": tag,
        "requests": len(payloads),
        "concurrency": concurrency,
        "wall_sec": round(wall_s, 3),
        "rps": round(len(payloads) / max(wall_s, 1e-6), 2),
        "statuses": statuses,
        "p50_ms": round(statistics.median(latencies), 2) if latencies else 0.0,
        "p95_ms": _percentile(latencies, 0.95),
        "p99_ms": _percentile(latencies, 0.99),
        "max_ms": round(max(latencies), 2) if latencies else 0.0,
    }


async def run_suite(proc_pid: int) -> dict[str, object]:
    rss_samples: list[float] = []

    def sample_rss() -> None:
        out = subprocess.run(
            ["ps", "-axo", "pid=,ppid=,rss="],
            capture_output=True,
            text=True,
            check=False,
        ).stdout
        children: dict[int, list[int]] = {}
        rss_map: dict[int, int] = {}
        for line in out.splitlines():
            parts = line.split()
            if len(parts) == 3 and parts[0].isdigit() and parts[1].isdigit() and parts[2].isdigit():
                pid, ppid, kb = int(parts[0]), int(parts[1]), int(parts[2])
                rss_map[pid] = kb
                children.setdefault(ppid, []).append(pid)
        total_kb = 0
        stack = [proc_pid]
        seen: set[int] = set()
        while stack:
            cur = stack.pop()
            if cur in seen:
                continue
            seen.add(cur)
            total_kb += rss_map.get(cur, 0)
            stack.extend(children.get(cur, []))
        rss_samples.append(round(total_kb / 1024.0, 1))

    limits = httpx.Limits(max_connections=1200, max_keepalive_connections=300)
    bench_headers = {"X-Forwarded-For": "198.51.100.250"}
    async with httpx.AsyncClient(base_url=BASE, timeout=30.0, limits=limits, headers=bench_headers) as client:
        for _ in range(90):
            try:
                r = await client.get("/healthz")
                if r.status_code == 200 and r.json().get("db") is True:
                    # Wait for road network snapshot warmup
                    st = await client.get("/api/v1/status")
                    if st.status_code == 200 and st.json().get("edges", 0) > 0:
                        break
            except httpx.HTTPError:
                pass
            await asyncio.sleep(0.5)
        else:
            raise RuntimeError("Server failed to warm up")

        sample_rss()

        # 1. Cold distinct cross-state corridors (zero cache reuse)
        cold_payloads = [
            {
                "origin": o,
                "destination": d,
                "risk_aversion": av,
                "mode": m,
                "simulation_rain_mm": rain,
            }
            for (o, d, av, m, rain) in CORRIDORS
        ]
        cold = await _measure_route_batch(client, 8, cold_payloads, tag="cold_distinct_corridors")
        sample_rss()

        # 2. Warm same diverse corridors @ concurrency 50, 100, 250, 500
        sweeps = []
        for c in (25, 100, 250, 500):
            batch = [cold_payloads[i % len(cold_payloads)] for i in range(max(c, 100))]
            res = await _measure_route_batch(client, c, batch, tag=f"diverse_warm_c{c}")
            sweeps.append(res)
            sample_rss()

        # 3. 1000-concurrency saturation step on /status + /route + /tiles + /district-connectivity
        async def _hit_mixed(i: int) -> tuple[str, int, float]:
            t0 = time.perf_counter()
            kind = ("status", "tile", "route", "districts")[i % 4]
            try:
                if kind == "status":
                    r = await client.get("/api/v1/status")
                elif kind == "tile":
                    r = await client.get("/api/v1/tiles/7/96/54.pbf")
                elif kind == "districts":
                    r = await client.get("/api/v1/district-connectivity")
                else:
                    r = await client.post("/api/v1/route", json=cold_payloads[i % len(cold_payloads)])
                return kind, r.status_code, (time.perf_counter() - t0) * 1000
            except httpx.HTTPError:
                return kind, 0, (time.perf_counter() - t0) * 1000

        t_mix0 = time.perf_counter()
        mixed_raw = await asyncio.gather(*(_hit_mixed(i) for i in range(1000)))
        mix_wall = time.perf_counter() - t_mix0
        sample_rss()

        mix_statuses: dict[int, int] = {}
        mix_lats: list[float] = []
        for _, code, ms in mixed_raw:
            mix_statuses[code] = mix_statuses.get(code, 0) + 1
            mix_lats.append(ms)
        mix_lats.sort()
        mixed_1000 = {
            "tag": "mixed_c1000_saturation",
            "requests": 1000,
            "concurrency": 1000,
            "wall_sec": round(mix_wall, 3),
            "rps": round(1000 / max(mix_wall, 1e-6), 2),
            "statuses": mix_statuses,
            "p50_ms": round(statistics.median(mix_lats), 2),
            "p95_ms": _percentile(mix_lats, 0.95),
            "p99_ms": _percentile(mix_lats, 0.99),
            "max_ms": round(max(mix_lats), 2),
        }

        # 4. Concurrent closure write + graph revision invalidation under route burst
        admin_tok = (
            await client.post(
                "/api/v1/auth/login",
                json={"username": "admin", "password": os.getenv("NER_ADMIN_PASSWORD", "ner-admin-local-only")},
            )
        ).json()["access_token"]
        inc_id = str(uuid.uuid4())
        create_resp = await client.post(
            "/api/v1/incidents",
            headers={"X-Session-Token": admin_tok},
            data={
                "report": json.dumps(
                    {
                        "id": inc_id,
                        "position": {"lon": 91.7458, "lat": 26.1445},
                        "incident_type": "landslide",
                        "severity": 4,
                        "passability": "blocked",
                        "reported_at": datetime.now(UTC).isoformat(),
                        "description": "Load-test temporary landslide blockage",
                    }
                )
            },
        )
        # Reconcile/close cleanly after burst
        rev_burst = await _measure_route_batch(client, 40, cold_payloads * 5, tag="during_revision_bump_c40")
        if create_resp.status_code == 200:
            await client.patch(
                f"/api/v1/incidents/{inc_id}",
                headers={"X-Session-Token": admin_tok},
                json={"resolved": True},
            )
        sample_rss()

        # 5. Live boundary & metrics inspection
        b_resp = await client.get("/api/v1/boundaries/districts")
        metrics = (await client.get("/api/v1/system/metrics")).json()
        return {
            "cold_distinct": cold,
            "diverse_sweeps": sweeps,
            "mixed_1000": mixed_1000,
            "closure_revision_burst": rev_burst,
            "boundaries_districts_count": len(b_resp.json()["features"]) if b_resp.status_code == 200 else 0,
            "peak_rss_mb": max(rss_samples) if rss_samples else 0.0,
            "rss_samples_mb": rss_samples,
            "metrics": metrics,
        }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    db_url = os.getenv("NER_FRESH_DATABASE_URL", "postgresql://ner_web:web_pw@127.0.0.1:55432/ner_fresh")
    env = {
        **os.environ,
        "DATABASE_URL": db_url,
        "NER_ENV": "development",
        "NER_ALLOW_DEV_DEFAULTS": "1",
        "NER_FLEET_ENABLED": "true",
        "NER_SESSION_SECRET": os.getenv("NER_SESSION_SECRET") or secrets.token_hex(32),
        "NER_ROUTE_RATE_LIMIT": "50000",
        "NER_READ_RATE_LIMIT": "50000",
        "NER_TILE_RATE_LIMIT": "50000",
        "NER_PACK_RATE_LIMIT": "50000",
        "NER_MUTATION_RATE_LIMIT": "5000",
        "NER_TRUSTED_PROXIES": "127.0.0.1/32",
        "PYTHONPATH": str(ROOT / "backend"),
    }
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "ner.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(PORT),
            "--workers",
            "2",
            "--backlog",
            "2048",
            "--log-level",
            "warning",
        ],
        cwd=str(ROOT / "backend"),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        report = asyncio.run(run_suite(proc.pid))
        (OUT_DIR / "diverse_benchmark_results.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(json.dumps(report, indent=2))
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    main()
