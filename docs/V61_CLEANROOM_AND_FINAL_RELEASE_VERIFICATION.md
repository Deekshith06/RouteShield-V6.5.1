# V6.1 Clean-Room Extraction & Final Release Verification

## Clean-Room Extraction Verification (`/tmp/ner_v61_cleanroom`)
Extracted `RouteShield_NER_V6.1_Actual_Working_Public_Demo.zip` cleanly into `/tmp/ner_v61_cleanroom` (with offline dataset files copied to `/tmp/ner_v61_cleanroom/data/v5`) and verified:
- **Frontend Dependencies & Build:** `npm ci --prefer-offline --no-audit --no-fund` (`590` packages in `8s`) -> `npx tsc --noEmit` (`0` errors) -> `npm run build` (`vite build` + `Workbox SW` generated `dist/sw.js` with `27` precached entries).
- **Clean-Room Frontend Regression Gate:** `npx vitest run --run src/v61AuditRegression.test.tsx` -> **`4 passed (4)`**.
- **Clean-Room Backend Verification:** `pytest -q tests/test_v61_runtime_remediation.py` -> **`3 passed in 2.19s`** (`backend_version == "6.1.0"`, `/api/v1/offline-slm-manifest` checksums verified, sparse `telephone` & `ambulance_station` honesty verified).

## Full Suite & Acceptance Summary
- **Backend Pytest Suite:** `69 passed` (plus `3 passed` solo V6.1 runtime verification).
- **Frontend Vitest Suite:** `14 test files passed, 63 tests passed` (`0` skipped).
- **Android Build & Emulator E2E:** `JAVA_HOME=/opt/homebrew/opt/openjdk@17 gradle --no-daemon lintDebug testDebugUnitTest assembleDebug` (`BUILD SUCCESSFUL`, 0 lint errors); `verify_android_emulator.py` verified startup, permission lifecycle, telemetry upload/401/offline queuing, and local ONNX + SQLite FTS5 (`11267` places). Physical device GNSS RF gate remains `BLOCKED`.
- **Browser Acceptance & Soak:** `verify_v61_acceptance.mjs` passed Chromium/Firefox/WebKit (`0 px` overflow, `0` critical/serious `axe-core` findings, `25` screenshots, `9.5 MB` MP4 walkthrough), real browser Q4 ONNX install (`Full Q4 AI ready`), 18-layer service overlays, zero-connectivity cold restart, and reconnection. Native `safaridriver` remained `BLOCKED` pending `Allow remote automation`. `90s` browser+backend soak completed `34` cycles with `0` API failures and zero JS heap leak (`26.3 MB -> 21.6 MB`).

## Preserved Archives
All prior release archives (`RouteShield_NER_V5*`, `RouteShield_NER_V6_Live_Journey_Intelligence.zip`) and `feature/v6-live-journey-intelligence` (`a5f9820`) were preserved intact alongside `RouteShield_NER_V6.1_Actual_Working_Public_Demo.zip` on `feature/v6.1-actual-runtime-remediation`.
