# V6.5 runtime recovery — evidence and limits

## Scope and baseline
Exact V6.4.1 archive SHA-256 matched its supplied checksum. The original Git checkout on the owner's Mac is unavailable; the supplied archive contains no `.git` metadata. No real branch or commit identity is asserted. Work occurred in a separate extracted copy. Original archives, data and model artifacts are preserved. The V6.5 request and previous audit ZIPs are included. Historical reports are not current runtime evidence.

## Actual corrections and test evidence
| Finding | Correction | Evidence |
|---|---|---|
| V65-01 (related to BUG-0001/0018) | Acceptance gateway previously served HTML 200 for missing JS/WASM/ONNX resources and unknown paths. Now exact declared views serve the shell; missing files return 404. Both Caddy configurations now restrict SPA rewrites to actual app routes. | Old gateway: 9 failures across the whole matrix; new: 13/13 controlled HTTP/startup tests. Caddy executable/deployment unavailable, configuration not runtime verified. |
| V65-02 (acceptance security) | Raw/encoded traversal, malformed paths, external symlinks and static POST rejected. No private production data was used. | Actual local HTTP gateway against isolated temporary files; before/after logs. |
| V65-03 (related to BUG-0019) | Fresh Compose named volume concealed bundled hazard artifacts. Explicit read-only bundled mount and single-generation fallback, preserving a local generation even if partial. Manifest resolved next to selected artifact. | 5/5 config checks, baseline 3/5. Hazard inference itself not executed. Conversational model weights remain missing. |
| V65-04 (acceptance startup) | Handle missing backend executable, write backend stdout/stderr, bound readiness probes, preserve prior acceptance evidence, stop backend on proxy startup failure. | New missing-executable test, not full FastAPI startup. |
| V65-05 (test consistency) | Backend API version assertion was stale at 6.2.0 while source reported 6.4.1. Candidate asserts 6.5.0; Vite, fallback, service worker and backend revised consistently. | Source comparison only; API test collection blocked. |

The 59 historical controlled checks were rerun successfully. New gateway checks: 13 passed, 0 failed; 12 were comparable with the original (3 passed, 9 failed). New model-path tests: 5 passed, 0 failed (3/5 on baseline). This gives 77 targeted checks across these groups, not 77 full integration tests. Separate real Chromium fixture navigation attempt failed due to `ERR_BLOCKED_BY_ADMINISTRATOR`. The browser executable smoke test itself passed. Browser policy was not bypassed. No actual application browser demonstration is claimed.

## Runtime blockers
- npm ci did not finish within bounded execution; raw debug output records registry EAI_AGAIN. Partial dependency directories were removed from the isolated copy.
- Python dependency resolution dry-run failed at asyncpg. Full pytest including continue-on-collection-errors encountered 16 collection errors, all reporting missing asyncpg; no successful backend execution asserted.
- Full frontend build failed for missing Node/Vite/PWA type packages; Node Playwright import failed. Python Playwright is present but local browser navigation is blocked.
- Docker, PostgreSQL clients absent. No actual database initialization, Caddy validation or physical GNSS performed.
- All 20 original artifact paths still absent; exact-path scan across available ZIPs found none. Regional graph and tiles remain unverified. The existing 11,267 places and bundled hazard data pass bundled-only integrity check. No new geographic records or model weights fabricated.
- No complete line-by-line review cycle, clean audit streak or full release gate passed. No security certification or production deployment performed.

## Reproduction on owner machine
Use original project resources or extract the ZIP into a new folder. Install the compatible dependencies using project lockfile and requirements in isolated environments. Restore original model artifacts and regional data; verify via `python3 scripts/check_v62_resources.py`. Do not bypass TLS or package integrity. Run `bash scripts/verify_v65_local.sh`; use `python3 scripts/v65_runtime_preflight.py` from an environment with `packaging` installed. Preflight checks Python requirement versions and Node package presence; it is not a full dependency graph or security verification. It reports Docker and psql presence as diagnostics, not required if a separately configured database is used.

For full app testing, configure a separately authorized isolated database using `NER_TEST_DATABASE_URL`, install Node Playwright browsers, build frontend, and use `NER_TEST_PYTHON` to identify the backend venv Python executable if not `backend/.venv/bin/python`. Then run `node scripts/verify_v65_acceptance.mjs`. The pre-existing test fixture/credentials requirements in `V641_RECHECK_AND_PROOF.md` still apply. Full acceptance is unexecuted. Preserve original geographic generation and do not copy unverified weights. Run `V65_REAL_BROWSER=1 node scripts/test_v65_runtime.mjs` for the optional real Chromium gateway fixture test where permitted; this is not an application test.

**Release: NO-GO.** Candidate only; all 36 historical findings remain pending complete application verification (BUG-0019 blocked), and nine prior V6.4.1 findings retain their controlled-only status. No finite audit proves universal absence of defects.

Missing/incompatible Python direct requirements: asyncpg, GeoAlchemy2, osmnx, osmium, httpx2, skops, Pillow, mapbox-vector-tile, hypothesis

Missing Node direct packages: 37
