# V5.2 Real User Failure Reproduction

## Objective
Reproduce the exact user-reported production failure (`uploaded_media_1795811943239.jpg`) where the live RouteShield Assistant displayed `DEGRADED_CONNECTION · 0 local places`, rendered a horizontal scrollbar across the suggestion strip and drawer, exposed raw `Tool:` diagnostics, and failed on:
- `Find a petrol station ahead on my route`
- `Where is the nearest reachable hospital?`
- `hi` (incorrectly triggering geographic place search and returning `"No matching facility was found in the downloaded data."`)

## Live Reproduction Harness
Implemented in [reproduce_v52_owner_failure.mjs](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/reproduce_v52_owner_failure.mjs) serving built frontend (`frontend/dist`) + live Uvicorn backend (`postgresql://ner_admin:test_admin_pw@127.0.0.1:55432/ner_fresh`) over a controllable local proxy (`http://127.0.0.1:18282` -> `127.0.0.1:18281`).

## Observed Failure Evidence ([repro_report.json](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/v5.2-repro/repro_report.json))
1. **Case A — Fresh Launch + Backend Unreachable/Interrupted (`repro_caseA_degraded_zero_places.png`):**
   - Requests to `/api/v1/status`, `/api/v1/regions`, and `/api/v1/tiles/{6}/{x}/{y}.pbf` failed with HTTP `502` + WebSocket handshake errors on `/ws/telematics`.
   - `headerShowsDegradedZeroPlaces: true` — Assistant header displayed raw `DEGRADED_CONNECTION · 0 local places`.
   - `chipBarHorizontalScrollbar: true` — horizontal overflow in the quick-suggestion chip row and card strip.
   - `hiCalledSearchPlaces: true` — typing `hi` executed `search_places` and returned `"No matching facility was found in the downloaded data."`.
   - `petrolAndHospitalFailed: true` — both queries failed silently against an empty in-memory index without indicating missing local data or triggering an online fallback / setup CTA.
2. **Case B — Fresh Launch Auto-Setup (`repro_caseB_same_session_after_setup.png`):**
   - `autoOpenedFirstLaunchSetup: false` — [Dashboard.tsx](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/Dashboard.tsx) line `39` explicitly called `setSetupOpen(false)` when onboarding/setup wasn't complete, preventing new users from being guided to download the 11,267 essential services package.
   - Code inspection further confirmed that `OfflineSetupModal`, `activatePack`, and `removePack` did not invoke `refreshPlacesIndex()` on completion and did not subscribe `AppContext` to `provisioningCoordinator`.

## Post-Fix Verification
All reproduced symptoms are resolved and verified via [verify_v52_complete_acceptance.mjs](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/verify_v52_complete_acceptance.mjs) across Chromium, Firefox, and WebKit ([v52_e2e_acceptance_report.json](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/v5.2-design/v52_e2e_acceptance_report.json)).
