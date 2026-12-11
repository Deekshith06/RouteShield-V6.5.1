# RouteShield NER — Final Performance & Resilience Report

**Test Artifacts:** [`load_results_before_caching_fix.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/final-performance/load_results_before_caching_fix.json), [`load_results.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/final-performance/load_results.json), [`live_parity_6modes.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/final-offline-tests/live_parity_6modes.json)

## 1. Concurrency Load Benchmark (Before vs After DEFECT-08 Caching Fix)

Executed against live FastAPI (`uvicorn --workers 1`) + `routeshield-test-pg` (`ner_fresh`, `71,129` road edges):

| Workload | Before Caching (`load_results_before_caching_fix.json`) | After Caching (`load_results.json`) |
|---|---|---|
| `GET /api/v1/status` (`250 reqs @ c=50`) | `250/250 200 OK` (`44.67 rps`, `p95=2350.52 ms`) | `250/250 200 OK` (`58.95 rps`, `p95=1747.35 ms`) |
| `GET /api/v1/status` (`1000 reqs @ c=500`) | `1000/1000 200 OK` (`53.89 rps`, `p95=17096.20 ms`) | `1000/1000 200 OK` (`77.56 rps`, `p95=11305.13 ms`) |
| `GET /api/v1/status` Spike (`1000 reqs @ c=1000`) | `1000/1000 200 OK` (`68.27 rps`, `p95=13644.31 ms`) | `1000/1000 200 OK` (`67.43 rps`, `p95=13915.66 ms`) |
| `POST /api/v1/route` (`100 reqs @ c=50`, 4-worker bounded queue) | `13x 200, 87x 503` (`p95=737.15 ms`) | `16x 200, 84x 503` (`p95=835.51 ms`) |
| `GET /api/v1/tiles/7/96/54.pbf` (`200 reqs @ c=100`) | **`23x 200, 177x TIMEOUT`** (`p50=20360.71 ms`) | **`200/200 200 OK` (`52.28 rps`, `p95=2113.42 ms`)** |
| `GET /api/v1/offline-graph?region=sikkim` (`40 reqs @ c=20`) | **`40/40 TIMEOUT`** (`p50=20021.26 ms`) | **`40/40 200 OK` (`45.04 rps`, `p50=354.45 ms`, `p95=588.51 ms`)** |
| `GET /api/v1/incidents` (`200 reqs @ c=100`) | `200/200 200 OK` (`9.61 rps`, `p95=18012.27 ms`) | **`200/200 200 OK` (`79.15 rps`, `p95=2267.51 ms`)** |
| `/ws/telematics` (`80` concurrent WS clients) | `80/80` connected & streamed (`0` errors, `0.289s`) | `80/80` connected & streamed (`0` errors, `0.159s`) |
| API RSS Memory (`before -> after`) | `391,936 KB -> 1,269,520 KB` (**+877 MB spike**) | `388,288 KB -> 278,304 KB` (**zero leak**) |

Post-spike `GET /api/v1/status` recovered immediately (`200 OK`), and `200 mm` simulated monsoon rainfall routing completed in `836.69 ms` (`200 OK`).

## 2. Offline TypeScript Worker vs Server Parity (`Guwahati -> Shillong`, `ner-central-corridor` Pack)

| Mode | Server Distance (m) | Offline Distance (m) | Dist Diff (%) | Server ETA (s) | Offline ETA (s) | Offline Latency (ms) |
|---|---:|---:|---:|---:|---:|---:|
| `fastest` | 98,265.54 | 98,265.57 | 0.0000% | 5,726.73 | 5,726.73 | 18.87 |
| `shortest` | 95,916.47 | 95,916.55 | 0.0001% | 5,904.34 | 5,904.34 | 6.83 |
| `risk_weighted` | 98,265.54 | 98,265.57 | 0.0000% | 5,726.73 | 5,726.73 | 7.92 |
| `essential_commodity` | 98,265.54 | 98,265.57 | 0.0000% | 5,726.73 | 5,726.73 | 7.42 |
| `emergency` | 98,265.54 | 98,265.57 | 0.0000% | 5,726.73 | 5,726.73 | 7.66 |
| `vehicle_restricted` | 98,265.54 | 98,265.57 | 0.0000% | 5,726.73 | 5,726.73 | 5.94 |

## 3. Resilience Scenarios Verified
- **Scenario H (Open-Meteo Weather & Flood API Outage):** Simulated upstream empty response against `ner_fresh`; `refresh()` cleanly raised `RuntimeError` while preserving all `71,119` existing risk scores untouched.
- **Scenario I (Live PostgreSQL Restart During Active Service):** Executed `docker restart routeshield-test-pg` while FastAPI was running; health endpoint recovered cleanly within `2` probes (~`1.0 s`) and computed `Guwahati -> Shillong` `200 OK`.
