# RouteShield NER V6.4.1 — targeted recheck and proof

## Outcome
The verified V6.4 archive was used as the baseline. The original register contains 36 items, each marked not fully application-verified. This does not mean 36 unmodified defects remain. None of the 36 is promoted to fully verified without integration evidence. BUG-0019 remains blocked. No original archived files, datasets or weights were removed.

## Newly reproduced defects and corrections
The same 10 controlled tests were executed against V6.4 and V6.4.1. Baseline: 1 passed, 9 failed. Candidate: 10 passed, 0 failed. The 49 prior isolated regression checks also pass; these groups cover different targeted behaviors, not complete integration.

| Related finding | Correction | Proof |
|---|---|---|
| BUG-0001 | The acceptance proxy explicitly forwards `/healthz` rather than returning index.html; cold offline audit now enables map observation | Actual loopback proxy test with synthetic upstream JSON and unavailable upstream status |
| BUG-0024/0034 | Browser recognition terminates when permission is revoked or network disappears, removes listeners and ignores late permission resolution; closing assistant/account changes cancel requests and clear old account conversation state | Controlled speech runtime: revoked permission, offline event, late permission resolution; previous natural-end test rerun |
| BUG-0035 | Outbox checks the active account before each send; stale telemetry responses cannot be published for another account; transient queue outages no longer log users out; account changes trigger retry; restrict automatic polling by role | Controlled actual extracted callback tests: mid-batch account switch, delayed telemetry, 503 preservation |
| BUG-0036 | Automatic reroute rejects empty/null replacement and prevents overlapping reroute work; restores off-route state on failed recalculation | Controlled actual extracted callbacks: null, empty, duplicate request |
| BUG-0035/0036 | Staging browser scenarios for authorized incident outbox recovery and actual off-route route-revision change | Scripts parse successfully, NOT executed; no integration PASS |

An incident upload already dispatched under an authorized session may still finish after local logout. The guard stops subsequent sends; it does not retract a completed network request. Actual OS/browser permission behavior, authenticated API synchronization, native telemetry upload queue recovery and regional routing remain unverified.

## Reproduction
Run `bash scripts/verify_v641_local.sh` from the extracted package. Raw baseline and corrected logs: `artifacts/v641-local/before.log` and `after.log`. Full scoped recheck: `regression.log`. The tests execute actual source functions using controlled dependencies; the health test runs the extracted actual acceptance proxy against a loopback test upstream. No real geographic movement, physical GNSS or new ONNX inference is asserted.

## Full verification blockers
- Full frontend production build failed because Node/Vite/PWA type packages are missing. Playwright, Vite and Vitest are absent in the current runtime. No browser acceptance run is claimed.
- Backend collection produced 16 errors due to missing dependencies (including asyncpg). No full backend test pass is claimed.
- Full resource check lists 20 missing model/metadata files; regional graph and tiles remain unverified. Bundled SQLite integrity is OK, 11,267 records, no bundled data checksum failure.
- No full three-pass or public-release security qualification performed.

## Staging-only acceptance
After provisioning the actual required model/map resources, installing locked dependencies, building and initializing the database, run `node scripts/verify_v641_acceptance.mjs`. Use an explicitly designated isolated `NER_TEST_DATABASE_URL` (the script refuses implicit production database fallback). For the additional reroute scenario set `NER_TEST_REROUTE_FIXTURE` to a JSON file with `fixes` containing independently sourced controlled observations (`lon`, `lat`, `advanceMs`, `speed` m/s, `heading` degrees) starting at the real selected route origin and then traversing an independently verified eligible off-route road. Optional `maxStartOffsetM` controls the final matching tolerance. For authorized recovery set `NER_TEST_ALLOW_WRITES=1` only on an isolated writable test DB, `NER_TEST_OPERATOR_USERNAME`, `NER_TEST_OPERATOR_PASSWORD`, `NER_TEST_TELEMETRY_DEVICE_ID`, and `NER_TEST_TELEMETRY_SEQ` for a pre-existing test fixture visible to that operator. The scenario writes an explicitly labeled test report through the UI and expects a matching receipt after reconnect. It verifies retrieval of pre-existing authorized telemetry, not new physical observations or native upload recovery. Missing fixtures block the gate. Never use production data/credentials. The added browser scenarios have only been syntax-checked; real runtime bugs may still exist.

**Release decision: NO-GO for unqualified public release.** No proof that all 36 items are fully resolved. Review the individual CSV register and raw evidence.
