# V6 Real-World Soak, Download Chaos & Weather Fault Report

## 1. Network Failure & Download Chaos Tolerance
Tested in [`frontend/src/v6LiveNavigation.test.tsx`](../frontend/src/v6LiveNavigation.test.tsx) and [`frontend/src/classicPremiumUi.test.tsx`](../frontend/src/classicPremiumUi.test.tsx):
- **Download Failure Staging (`1%`, `10%`, `50%`, `90%`, `99%`):** Simulated HTTP `503` and HTTP `429` (`Retry-After`) interruptions verify:
  - No false `READY` transition on incomplete resource bundles (`PARTIALLY_READY` preserved cleanly).
  - Existing valid packs and isolated incident report IndexedDB store (`ner-field-reports`) remain intact.
- **Open-Meteo Fault Injection (`backend/tests/test_v6_weather_junctions_imagery.py`):**
  - Warm cache serves repeated requests with `1` upstream fetch.
  - Upstream outage with expired warm cache falls back to labeled stale `cached` forecasts (`<= 6h`).
  - Cold miss during outage strictly returns `freshness: "unavailable"` with `null` metrics — never inventing fake rainfall/temperatures.

## 2. Continuous Soak Execution
- `10,000` GPS fixes over a `56 km` multi-edge route (`scripts/run_v6_soak_benchmark.ts`) completed in `89.5 ms` with `+4.7 MB` RSS drift (`91.4 MB -> 96.1 MB`).
- Zero uncaught exceptions or leaked intervals across preview playback transitions, route replacement prompts, and pause/resume cycles.
