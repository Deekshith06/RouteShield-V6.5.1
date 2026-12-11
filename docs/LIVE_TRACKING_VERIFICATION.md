# RouteShield NER — Personal & Fleet Live Tracking Verification

## 1. Personal Live Tracking (`LocationAndTrackingView.tsx` & `gpsDiagnostics.ts`)

- Explicit user-controlled lifecycle (`Start tracking`, `Pause`, `Resume`, `Stop`, `Follow location`, `Battery-aware cadence`, `Clear recorded track`, `Export GPX`, `Export JSON`).
- Signing out immediately invokes `gpsController.stop()` and clears `clearWatch` listeners (`AppContext.tsx:350`).
- Filters implausible speed spikes (`> 95 m/s`) and stationary jitter (`< 3.5 m` when `< 0.8 m/s`) from recorded distance while retaining raw accepted sample counters (`Filtered / raw fixes`).
- **XML Safety Hardening:** `exportTrackAsGpx()` uses single-pass character lookup escaping `&`, `<`, `>`, `"`, `'` cleanly (verified by Semgrep with zero blocking findings).

## 2. Authorized Fleet vs. Public Simulation Separation

- Backend security (`test_public_001_003_007_013_live_db_auth_persistence_devices_and_route_scaling` & `test_rbac_seven_role_matrix_tokens_uploads_sqli_xss_and_csrf`) confirms:
  - Private device telemetry (`GET /api/v1/telemetry/live`, `POST /api/v1/telemetry`) requires authenticated operator session tokens and validates enrolled `device_id` ownership + monotonic `seq_no` / timestamp anti-replay.
  - Public unauthenticated views see only WebSocket demonstration convoys explicitly flagged as `SIMULATED`, never private driver coordinates (`16_desktop_fleet_tracking.png`).
  - Telemetry disconnections mark simulated vehicles `Disconnected` rather than fabricating motion.
