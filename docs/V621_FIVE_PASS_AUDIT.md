# RouteShield NER 6.2.1 — five local verification runs

**Release decision: NO-GO for public release.** This is a repaired source candidate, not a demonstrated complete running system. Base: previously supplied V6.2 Partial Remediation ZIP; prior source/data retained. Historical screenshots, test counts and reports are historical only.

## Changes and review ledger

| Source / block | Defect and change | Verification scope |
|---|---|---|
| frontend/src/previewPlayback.ts (entire new module); AppContext.tsx 423, 1383–1405 | Discrete maneuver timer replaced with elapsed-time fractional cursor, sampled along actual polyline by edge travel time and physical segment length; reset on route change and pause at end. Preview cannot change device fixes. | Strict standalone TS check and 1,001 synthetic sampled positions each run; full rendered preview untested. |
| MapHomeView.tsx 194–210; RouteSheet.tsx 130–136, 276–335 | Camera and marker read the same sampled preview position; planned distance/time derive from actual sampled edge progress; restart and end boundary added. | Syntax/import checks, sampling tests. React integration not executed. |
| AppContext.tsx 811–965, 1630–1650, 1685–1692 | Start live now starts geolocation watch after the user action; only live navigation handles position callbacks; use original observation timestamp, ignore duplicate callbacks, preserve metrics when a fix expires, prevent stopped/paused navigators from receiving stale asynchronous reroute results. | Syntax; no actual browser/GNSS testing. |
| gpsDiagnostics.ts 123–143 | Reject future/out-of-order timestamps, drop implausible reported speed. | Actual pure function tests. |
| serviceGeometry.ts (new); MapHomeView.tsx 266–318 | Replace every-fourth-edge point sampling with distance-to-segment corridor matching and bounding-box pruning; remove fixed junction count truncation. | Actual corridor geometry tests, not performance or rendered marker validation. |
| MapHomeView.tsx 333–345, 400; RouteSheet.tsx 403–406, 722–734 | Align display with selected offline route; preserve separate fastest/detour summary values. | Syntax checks; actual map tests pending. |
| AppContext.tsx 987–1048, 1245–1250 | Prevent overlapping status polling; use current local availability ref rather than initial stale closure. | Syntax only. |
| weatherClient.ts 78–139 | Reject mismatched route caches, expired or invalid timestamps; preserve unavailable checkpoints; do not accept aborted stale responses. | Actual cache code executed against controlled fetch/storage. |
| AppContext.tsx 1406–1472 | Abort obsolete weather requests, ignore stale responses, calculate checkpoint offset from cumulative edge travel times instead of fraction of edge count, clear outdated context. | Syntax only, no live provider calls. |
| backend/ner/weather_service.py 58–76, 115–204 | Reject out-of-horizon forecast hours; preserve null precipitation and unknown advisory; recognize WMO clear-sky code 0; handle invalid/nonfinite metrics, request sufficient forecast days and reduce cache-key location ambiguity. | Actual service executed with controlled provider fixture. |
| buildInfo.ts, sw.ts, vite.config.ts, contracts.py, main.py and relevant current assertions | Synchronize candidate version 6.2.1. | Parser/import review, not served browser build. |

## Five repeated verification runs

See `artifacts/v63-audit/five_runs.log`. Four passes completed in one invocation; its time limit interrupted the fifth, which was restarted and completed separately. Each completed run passed:

- Syntax/transpilation and static relative-import checks: 70 TypeScript files, 24,233 lines.
- Python AST parsing: 54 files, 15,170 lines.
- Strict standalone TypeScript compilation of pure navigation, geometry, GPS and weather modules; actual preview/geometry/GPS/weather regression functions.
- 1,001 synthetic positions per run with monotonic remaining distance and time; all fixture maneuver endpoints; corridor matching, bad GPS inputs and weather-cache cases.
- Actual backend weather logic with controlled responses.
- Four isolated AI readiness scenarios (no actual model execution).
- WebSocket loopback upgrade/forwarding/offline-refusal against synthetic upstream (not production backend).
- SQLite integrity, 11,267 records and bundled data integrity checks.

Total: 5 completed repetitions, 5,005 sampled synthetic preview positions. No claim of independent exhaustive human line-by-line review, full typechecking, full route trace or five live application tests. The line counts reflect automated parsing, not proof of correctness. Targeted manual source review was performed on the modified paths. All full frontend/browser integration changes are unverified until dependencies and graph are available.

## Blockers and untested gates

- `npm ci --offline --ignore-scripts --no-audit --no-fund`: exit 1 (ENOTCACHED; missing zustand tarball and other dependencies). Earlier registry connectivity failure is recorded in V6.2. Full tsc/Vite/Vitest/Playwright not run.
- Full backend pytest: exit 2 during collection, 16 collection errors (missing asyncpg and other dependencies). No full backend pass; live PostGIS not available.
- Original browser Q4 and native INT4 fine-tuned model packages missing; actual conversational AI cannot be installed/tested here. The existing classifier and SQLite records remain bundled.
- Original regional road graph/PostGIS backup, offline tiles, ner_junctions_v6.json and ner_imagery_manifest.json absent. No substitutes fabricated. Full navigation replay, actual facility rendering, real weather/network recovery, physical GNSS, native Safari, Android and security release scans not performed. Prior residual vulnerability register remains in force.
- Actual live application integration and exhaustive manual review of every source line remain pending. The acceptance script remains fail-closed. Do not deploy publicly or use as a certified emergency system.

Run available checks using `bash scripts/verify_v621_local.sh` from extracted project. Full setup follows `docs/V62_SETUP.md` and `scripts/check_v62_resources.py` (without --bundled-only exits nonzero for missing artifacts). Restore original packages, install dependencies, start production-equivalent gateway and run all acceptance tests on the target device before qualification.
