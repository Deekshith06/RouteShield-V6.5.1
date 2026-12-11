# Task 8 — Final Mixed-Workload & Multi-Worker Benchmark Results

Executed [`run_diverse_benchmarks.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/run_diverse_benchmarks.py) against `--workers 2` Uvicorn + PostgreSQL `ner_fresh` (`71,129` edges, `419/419` fresh Open-Meteo weather/flood cells, `90231cb...` model digest):

## 1. Diverse Cold-Start, Warm-Sweep, Saturation & Live Revision Burst (`--workers 2`)

| Benchmark Stage | Requests / Concurrency | HTTP 200 | Wall Time | RPS | p50 (ms) | p95 (ms) | Max (ms) |
|---|---|---|---|---|---|---|---|
| Cold Distinct 8-Corridor Sweep | `8 / c=8` | **`8/8`** | `2.888 s` | `2.77` | `1,798.21` | `2,886.70` | `2,886.70` |
| Warm Diverse Sweep (`c=25`) | `100 / c=25` | **`100/100`** | `3.956 s` | `25.28` | `240.38` | `3,044.32` | `3,389.69` |
| Warm Diverse Sweep (`c=100`) | `100 / c=100` | **`100/100`** | `1.310 s` | `76.32` | `1,128.35` | `1,258.91` | `1,275.98` |
| Warm Diverse Sweep (`c=250`) | `250 / c=250` | **`250/250`** | `5.146 s` | `48.58` | `2,698.66` | `4,836.94` | `5,113.28` |
| Warm Diverse Sweep (`c=500`) | `500 / c=500` | **`500/500`** | `5.858 s` | `85.35` | `2,969.38` | `5,598.04` | `5,801.42` |
| Mixed Saturation (`c=1000`) | `1,000 / c=1000` | **`1,000/1000`** | `10.420 s` | `95.97` | `5,955.19` | `9,324.75` | `10,144.28` |
| Live Revision Bump Burst (`c=40`) | `40 / c=40` | **`40/40`** | `8.081 s` | `4.95` | `7,214.58` | `8,066.52` | `8,080.14` |

- **Server Error Count:** `errors_5xx = 0`, `rate_limited = 0`, self-hosted district features = `123`.
- **Two-Worker RSS Envelope:** `1,872.3–2,839.6 MB` aggregate across both Python processes holding in-memory `71,129`-edge routing snapshots.
- **Offline Client Routing (`playwright_e2e_report.json`):** Computed Guwahati → Shillong (`31` turn-by-turn steps) on `ner-central-corridor` (`33,524` edges) in **`25.6 ms local`**.
