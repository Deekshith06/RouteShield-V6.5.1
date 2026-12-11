# RouteShield NER V6.3 — Targeted remediation candidate (NO-GO for public release)

Input: verified `RouteShield_NER_V6.2.1_Five_Pass_Remediation.zip`, SHA-256 `3f7a1d90170aeb7219715b6c77490e311edd3cc5623ad757ba68cc379085a66f`. Original archive untouched. Work performed on a new extracted copy, not the Mac repository or Git branch. No original data or trained models removed.

## Verified before and after

Executed actual TypeScript modules using strict compiler settings and controlled fixtures. Baseline: 2 passed, 14 failed. Updated: 18 passed, 0 failed (two additional harness checks applicable only to new implementation). Some baseline failures reflect absence of new helper functions, not an independently reproduced production bug. The config assertions are static checks. This is not 18 completed end-to-end defect closures.

Other executed checks: parser/import scan 71 TypeScript files and 24,388 lines; 54 Python files parsed; 1,001 sampled preview positions in existing regression; 4 isolated model-readiness checks; controlled backend weather test; WebSocket loopback handshake/frame forwarding; bundled data integrity and 11,267 SQLite places. All scoped checks passed. Logs under `artifacts/v63-local/` are from this execution.

## Defect disposition

| ID | Status | Evidence and limitation |
|---|---|---|
| BUG-0001 | CONFIGURATION PATCHED; STATIC CHECK PASS | /healthz forwarded in Vite/default Caddy; real gateway deployment not run. |
| BUG-0002 | ISOLATED REGRESSION PASS | Rejects 200 HTML, invalid JSON, bad schema, degraded DB, and handles tested HTTP errors and timeout. |
| BUG-0003 | CONFIGURATION PATCHED; STATIC CHECK PASS | Same-origin microphone enabled, camera remains disabled. Real browser permission/audio test blocked. |
| BUG-0004 | ISOLATED REGRESSION PASS | Remaining checkpoint calculation uses partial edge and remaining travel durations; actual AppContext/provider integration untested. |
| BUG-0005 | PATCHED; RUNTIME VERIFICATION PENDING | Online 15-minute refresh / offline one-minute revalidation, latest callback ref and cleanup. No wall-clock browser verification. |
| BUG-0006 | ISOLATED REGRESSION PASS | Rejects expired checkpoint and wrong UTC forecast bucket, preserves zero rainfall. Provider fetch time, not meteorological model issuance, is the existing timestamp contract. |
| BUG-0007 | ISOLATED REGRESSION PASS | Aborted request returns null instead of cached response in both pre-aborted and in-flight cases. |
| BUG-0008 | ISOLATED REGRESSION PASS | Unavailable server resource now 503; valid versioned/checksummed empty metadata replaces cache; older or corrupt update retains prior; UI empty update connected. Backend endpoint integration not run. |
| BUG-0009 | ISOLATED REGRESSION PASS | 32-case truth table consistent between both classifiers; online network with inaccessible backend remains degraded. |
| BUG-0010 | PATCHED; RUNTIME VERIFICATION PENDING | Removed independent competing reconnect probe; status polling uses abort and generation invalidation. Browser timing/race tests not run. |
| BUG-0011 | ISOLATED REGRESSION PASS | Fractional split of physical geometry tested at 1,001 points; AppContext/MapLibre rendering integration not run. |
| BUG-0012 | ISOLATED REGRESSION PASS | Precomputed full-route projection excludes passed same-edge locations and ambiguous reversed loops; geographic overlay is not road-access proof. |
| BUG-0013 | PATCHED; RUNTIME VERIFICATION PENDING | Traffic controls use all five scope filters, including conservative ahead projection. Actual dataset unavailable. |
| BUG-0014 | PARTIAL; ISOLATED IMAGE VERIFICATION PASS | Preview/live photo component checks hash/MIME and direction, bounded byte read and diagram fallback; no verified real photographs or browser image rendering proof. |
| BUG-0015 | TEST HARNESS UPDATED; NOT RUN | Idempotent layer selection and actual MapLibre rendered-feature/category/cluster observation. Browser unavailable. |
| BUG-0016 | TEST HARNESS UPDATED; ISOLATED TRACE GENERATOR PASS | Controlled full-geometry browser replay with per-fix position/metric checks, maneuver coverage and arrival assertions; not run on actual regional graph. |
| BUG-0017 | TEST HARNESS UPDATED; BLOCKED | Cold offline test requires unique fresh reply ID and onnx_local_slm runtime; actual model artifacts unavailable, browser not run. |
| BUG-0018 | ISOLATED REGRESSION PASS | Fail-closed browser-scope gate supports all-PASS fixture, fails missing/false checks; public and hardware qualification remain separate. |
| BUG-0019 | BLOCKED; NOT FIXED | 20 original external artifact files absent; all available archives searched; graph/tiles not available. No fake replacement. |
| BUG-0020 | ISOLATED REGRESSION PASS | No default/remote voice offline; both assistant/turn speech paths protected. Real audio output and delayed voice runtime tests remain unexecuted. |

## Remaining blockers

- Registry DNS resolution failed; `npm ci --offline` also failed (missing package cache). Production build failed because Vite/PWA/Node types are not installed. Full dependency-aware React/MapLibre type checking is NOT complete.
- Backend pytest collection failed with 16 errors (including missing asyncpg). No full backend tests ran. The isolated weather test used controlled HTTP fixtures only.
- Browser acceptance could not launch because Playwright is missing. The new acceptance harness has syntax checks and isolated trace/gate tests but has NOT been exercised with real MapLibre, Safari, PostGIS or ONNX. Treat new UI/harness source as unqualified pending integration tests.
- The browser Q4 and native INT4 original weights/tokenizers and junction/imagery files (20 files total) were not in any accessible project archives. Complete regional graph and vector tiles still unavailable/unverified. No fabricated datasets or model substitutions. Original 11,267-record dataset preserved.
- No attached Android device, no physical GNSS tests, no actual speech output, no full security/container scan or sustained soak. No real running localhost deployment was established.
- The exhaustive three complete manual line-by-line reviews and five full final qualification passes were not completed. The previous audit coverage register is included as historical evidence, not expanded into invented review coverage. Scope was targeted remediation and isolated checks, not a complete new audit.

## Evidence

`source-changes.patch` is a unified textual source diff, not a Git commit. `changed-source-checksums.sha256` identifies the actual edited files. `before-regressions.log`, `after-regressions.log`, `preview-regression.log`, `backend-weather.log`, `ai-readiness.log`, `websocket.log`, `typescript-syntax.log`, `python-syntax.log`, `build.log`, `backend-collection.log`, `browser-acceptance.log` and both resource logs record actual results. The `defects-after.csv` and `release-gate-results.json` are the authoritative status, not previous V6 reports.

The MapLibre audit event is explicitly opt-in via initial `?audit=1` and read-only: it reports visible feature counts, local map center and already-rendered/planned route geometry to the current page. The controlled watch exists only in Playwright's isolated page, not a production location injection API. Browser trace tests are controlled software observations, never physical satellite measurements.

Run `bash scripts/verify_v63_local.sh` for scoped checks (Node 20.19+, TypeScript compiler, Python with httpx). Run full resource check separately; it intentionally exits nonzero while required artifacts are missing. The V6.3 browser acceptance successor is `scripts/verify_v63_acceptance.mjs`; prior V6.2 script retained for history. The successor fails closed when any mandatory browser gate fails or is not run. Public release, native Safari and physical field qualification remain independent.

**Final decision: partial source remediation candidate. Do not deploy publicly or rely on this as a certified emergency navigation system.**
