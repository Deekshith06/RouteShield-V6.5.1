# V6 Performance, Scalability & Soak Resource Budget Report

## 1. Frontend Build & Bundle Size
Measured via `npx tsc --noEmit && npm run build` (`vite 6.4.6` + PWA SW):
- Main application bundle (`dist/assets/index-*.js`): `1,848.49 kB` (`529.25 kB` gzip)
- MapLibre Web Worker (`dist/assets/maplibre-gl-worker-*.mjs`): `550.75 kB`
- Transformers.js Web runtime (`dist/assets/transformers.web-*.js`): `598.71 kB` (`174.13 kB` gzip)
- Routing Web Worker (`dist/assets/routingWorker-*.js`): `8.25 kB`
- Precache Service Worker entries: `27` entries (`30,867.54 KiB`)

## 2. 10,000-Tick Continuous Navigation Soak Benchmark
Executed via [`scripts/run_v6_soak_benchmark.ts`](../scripts/run_v6_soak_benchmark.ts) (`artifacts/benchmarks/v6_soak_benchmark.json`):
- **Simulated Journey:** `56,000 m` (`200` edges), `10,000` continuous 5 Hz GPS fixes (~`33.3` minutes of continuous travel).
- **Total Wall Compute Time:** **`89.5 ms`** (`~0.009 ms` per fix including map matching and maneuver state update).
- **Process RSS Memory Stability:** Baseline `91.4 MB` -> Post-10,000 ticks `96.1 MB` (**`+4.7 MB` delta**, bounded heap, zero leak growth).

## 3. ML Intent & End-to-End Inference Speed
- Trained V6 linear intent artifact (`routeshield-intent-clf-v5.json`): `1,384,374` bytes; training completed in `2.57 s` (`ml-assistant/train_v6_classifier.py`).
- Offline service discovery + grounding executes deterministically in low single-digit milliseconds across all `11,267` places cleanly in-memory (`OfflinePlaceSearchIndex`).
