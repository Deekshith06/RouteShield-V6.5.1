# V6.2 local remediation — partial release candidate, NOT public-qualified

Base: the actual V6.1 distribution SHA-256 `c47ac2b7e204fd58a15ef1cd723bc09e8aa0b5731a8f55010a63c40f70d1c843`. The original V6.1 and V5 archives have not been changed. This is an updated source archive, not a built/live deployment. Historical reports and screenshots under artifacts/ and docs/ describe their original releases, not V6.2.

## Changes applied

| File / block | Root cause / corrective change | Verification |
|---|---|---|
| `frontend/src/components/MapHomeView.tsx`, camera-ready callback/effects | Ref assignment alone did not cause pending preview effects to rerun. Stable callback and readiness state trigger pending camera synchronization; a separate amber simulated preview marker does not mutate device fixes. | Syntax only; rendered browser test blocked. |
| `frontend/src/MapCanvas.tsx`, CameraControllerBridge, primary-route source | Changing route collections repeatedly recreated camera controls; latest bounds are now stored in a ref. An explicitly empty remaining route no longer falls back to the original route. | Syntax only; rendered browser test blocked. |
| `MapHomeView.tsx`, route split, servicesGeoJson, serviceDisplayNotice | Preview route split follows selected maneuver; arrival clears remaining route; missing route context no longer displays unrelated facility results. Removed arbitrary 1200-place truncation; distinguish loading/corrupt/no route from no results. | Syntax only; performance and UI tests pending. |
| `AppContext.tsx`, initial service layers and scope | Previously all layers were disabled by default and required a route. Start with hospitals/fuel in viewport mode, preserve Hide all behavior. | Syntax only. |
| `MapCanvas.tsx`, handleMapClick, cluster layers | Add cluster click expansion; avoid text-symbol layer when self-hosted style lacks glyphs. | Syntax only; map compatibility requires browser tests. |
| `localAiClient.ts`, initVerifiedOnnxSlmFromCache and getVerifiedLocalAiRuntimeState | Cache presence or old digest is not proof of active model. Verify all declared shard checksums and require fresh engine initialization/self-test. | Four isolated readiness checks pass; actual model absent. |
| `backend/ner/main.py`, offline_slm_manifest | Manifest alone could advertise nonexistent model files. Return unavailable for missing/wrong-sized files, invalid paths or missing core files. | Python parsing; runtime not run. |
| `frontend/src/main.tsx`, requestActiveSwRevision | UI claimed new revision using a hardcoded constant. Query actual controlling worker with MessageChannel. | Syntax only. |
| `RouteSheet.tsx`, preview panel; `AssistantPanel.tsx`, reply rows | Add observable metrics and reply identifiers for regression testing. | Syntax only. |
| `scripts/verify_v62_acceptance.mjs`, `v62_websocket_proxy.mjs` | Replace capped one-step pass condition with forward/backward checks; per-reply isolation instead of whole chat history; fail closed on recorded errors; use relative project path and external test DB configuration; forward WebSocket upgrades. | Node syntax and synthetic loopback proxy test pass. Full browser acceptance remains unexecuted. |
| `data/v5`, `data/hazard_*` | Recovered real V5 place JSON, SQLite, emergency directory and three original hazard artifacts. All corresponding original manifest hashes matched; Android SQLite hash is identical. Restored ONNX manifest from V6.1 archived evaluation report, NOT weights. | SQLite integrity, 11,267 records; checksums pass. |

## Actual local results

- `python scripts/check_v62_resources.py --bundled-only`: PASS. The full preflight exits 1 because external resources are missing.
- `node scripts/test_v62_source.mjs`: 10 changed TypeScript files parsed/transpiled, 4 isolated AI readiness scenarios pass. This is not dependency-aware type checking or a browser/inference test.
- `node scripts/test_v62_proxy.mjs`: actual local WebSocket upgrade/frame forwarding and offline refusal pass against a synthetic upstream. No RouteShield backend runtime was exercised.
- Python AST parsing: 43 files pass. Not equivalent to pytest.
- `npm ci --ignore-scripts`: FAILED; registry DNS `EAI_AGAIN`, dependencies unavailable. Full tsc, Vitest, Vite, Playwright, Docker/PostGIS, Android and security scans not run.
- Native Safari, physical GNSS, real full-journey moving trace, offline conversational inference, weather and sustained soak remain unverified. The preview marker is a discrete maneuver-position marker, not continuous interpolated playback. The new acceptance script deliberately fails the final release gate even if its currently implemented assertions pass; additional evidence-driven tests must be implemented before that gate is removed.

## Missing external resources and release decision

The supplied ZIPs did not contain full browser/Android conversational ONNX weights, junction/imagery metadata, regional routable graph database or offline vector tiles. No geographic or model data was fabricated. The 3 ordinary public phones and 2 emergency phones are mapped records, not confirmed operational. The actual source/model licenses and previous residual security findings must be respected.

**NO-GO** for public release, physical field pilot and emergency certification. This archive is a partially repaired development candidate. Install original missing artifacts at paths in `data/v5/assistant_v51_onnx_manifest.json`, provision a real database/graph and complete all remaining tests before deploying.

Actual evidence: `artifacts/v62-local/`. See `V62_SETUP.md` and `V62_REQUIRED_WORK.md` for next steps and original scope.
