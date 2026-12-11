# RouteShield NER — Performance & Scalability Report

All measurements reported below were executed locally against the isolated PostgreSQL 16 + PostGIS 3.7 + pgRouting 4.0.2 test container (`ner_fresh`, `71,129` directed OSM road edges across all 8 NER states + North Bengal NH-10/NH-27 connector).

## 1. Multi-Mode 8-State Routing Latency (`artifacts/benchmarks/phase3_routing_benchmark.json`)

- **Graph size:** `71,129` directed edges, `9` turn restrictions.
- **Scope:** `8` inter-state and hill-corridor routes (`Gangtok->Guwahati`, `Guwahati->Itanagar`, `Guwahati->Imphal`, `Guwahati->Agartala`, `Guwahati->Shillong`, `Silchar->Aizawl`, `Dimapur->Kohima`, `Guwahati->Dibrugarh`) × `3` routing modes (`risk_weighted`, `emergency`, `essential_commodity`) × `5` warm iterations = `120` route computations.
- **Aggregate Latency:**
  - `p50`: **`123.33 ms`**
  - `p95`: **`448.42 ms`** (well below `< 1000 ms` target)
  - `max`: **`476.40 ms`**
- **Sampled Per-Corridor `risk_weighted` Medians:**
  - `Dimapur -> Kohima (NL)` (69.28 km): `9.24 ms` p50
  - `Silchar -> Aizawl (AS-MZ)` (172.18 km): `28.53 ms` p50
  - `Guwahati -> Shillong (AS-ML)` (99.36 km): `31.12 ms` p50
  - `Guwahati -> Itanagar (AS-AR)` (314.32 km): `116.87 ms` p50
  - `Gangtok -> Guwahati (SK-AS)` (518.95 km): `125.10 ms` p50
  - `Guwahati -> Dibrugarh (Upper AS)` (434.67 km): `194.89 ms` p50
  - `Guwahati -> Imphal (AS-MN)` (468.79 km): `229.49 ms` p50
  - `Guwahati -> Agartala (AS-TR)` (535.65 km): `273.73 ms` p50

## 2. Concurrent HTTP Load & Backpressure (`artifacts/benchmarks/phase13_load_benchmark.json`)

| Endpoint | Concurrency | Status Counts | `p50 (ms)` | `p95 (ms)` | `max (ms)` | Notes |
| --- | ---: | --- | ---: | ---: | ---: | --- |
| `GET /api/v1/status` | 1 | `200: 1` | 84.87 | 84.87 | 84.87 | Single healthy request |
| `GET /api/v1/status` | 25 | `200: 25` | 540.88 | 671.85 | 674.35 | 36.8 req/s |
| `GET /api/v1/status` | 100 | `200: 100` | 1003.69 | 1401.43 | 1439.01 | 66.2 req/s, zero errors |
| `GET /api/v1/status` | 500 | `200: 500` | 4503.35 | 7470.27 | 8242.94 | 58.9 req/s, zero crashes/500s |
| `POST /api/v1/route` | 1 | `200: 1` | 3588.11 | 3588.11 | 3588.11 | Cold-start graph load into RAM |
| `POST /api/v1/route` | 25 | `200: 4`, `503: 21` | 197.24 | 232.97 | 243.75 | Semaphore bounded (`4` workers) prevents OOM |
| `POST /api/v1/route` | 100 | `200: 8`, `503: 86`, `429: 6` | 351.02 | 447.48 | 495.27 | Backpressure (`503`) + rate-limit (`429` >120/min) verified |

## 3. UI Rendering Optimization

- Removed the `90 ms` React `setPulse` interval loop from [`MapCanvas.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/MapCanvas.tsx), eliminating ~11 forced full-tree React re-renders per second while preserving crisp MapLibre vector halo styling.
