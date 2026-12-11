# V6.1 Sustained Soak & Performance Benchmark Report

## 1. Real Wall-Clock Browser + Backend Endurance Soak (`scripts/run_v61_soak_benchmark.mjs`)
- **Measured Wall Duration:** `90 s` continuous Chromium MapLibre + Vite dist + live FastAPI/PostgreSQL session.
- **API & UI Cycles:** `34` cycles, `34` live `/api/v1/services/search` requests, **`0` API failures**, **`0` uncaught page errors**.
- **Browser JS Heap Stability:** Started at `26.3 MB` (`784` DOM nodes), ended cleanly at **`21.6 MB`** (`780` DOM nodes) — zero heap growth or detached-DOM leak.
- **Backend FastAPI Process RSS:** Started at `1186.8 MB`, peaked at `1549.4 MB`, settled at `1345.9 MB` (OSM/geospatial graph & place indexes resident in worker memory).

## 2. Offline CPU Corridor Navigation & Map-Matching Soak (`scripts/run_v6_soak_benchmark.ts`)
- **Simulated Corridor Workload:** `10,000` high-frequency GPS ticks at `5 Hz` (`33.3 min` simulated corridor drive across `200` edges / `56.0 km`).
- **Execution Time:** **`108.6 ms`** total for A* routing, step generation, 10k `RoadMapMatcher.matchGpsFix` projections, and `TurnNavigator.updatePosition` updates.
- **Node RSS Drift:** `92.1 MB -> 96.1 MB` (`+4.0 MB` delta).
