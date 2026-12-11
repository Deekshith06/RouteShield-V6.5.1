# RouteShield NER V6 — Phase 0 Baseline Audit Report

- **Branch & Commit Audited:** `feature/v6-live-journey-intelligence` (branched cleanly from V5.2 commit `4342d0f00e72909bc2f788c6ecc19f08cc3c83b4`)
- **Database:** PostgreSQL 16 + PostGIS (`ner_fresh` & `ner_test` at `127.0.0.1:55432`)

## 1. Baseline Infrastructure & Data Claims Verified
| Metric / Claim | Live Verification Result |
|---|---|
| Directed Road Edges (`road_segments`) | **`71,129`** rows verified in PostGIS `ner_fresh` (and `33,808` nodes in offline graph pack) |
| Turn Restrictions (`turn_restrictions`) | **`12`** rows verified in PostGIS `ner_fresh` |
| Essential Service Records | **`11,267`** rows verified identically across PostGIS `essential_services`, `data/v5/ner_essential_services.json`, and `data/v5/ner_places_v5.sqlite` |
| 8-State NER Geographic Coverage | Verified in `ner_places_manifest.json`: Assam (`4,827`), Sikkim (`1,449`), Connector/Border (`1,344`), Meghalaya (`966`), Manipur (`605`), Arunachal Pradesh (`595`), Nagaland (`590`), Mizoram (`524`), Tripura (`367`) |
| Historical Release Archives (`V5`, `V5.1`, `V5.2`) | Preserved intact; `RouteShield_NER_V5.2_*.sha256` passed `shasum -a 256 -c` (`OK`) |

## 2. Baseline Automated Test & Benchmark Execution Results
- **Backend (`pytest -q`):** **`64 passed, 0 failed`** (`61.21s`).
- **Frontend (`npm test`):** **`55 passed (12 files)`** (`5.45s`).
- **TypeScript + Production PWA Build (`tsc --noEmit && vite build`):** Exit `0` (`3.79s` app + `1.64s` service worker; `27` Workbox precache entries, `30,716.75 KiB`).
- **Android Companion (`gradle --no-daemon testDebugUnitTest`):** `BUILD SUCCESSFUL` (`6s`, `23` tasks).
- **Deployed TypeScript Assistant Eval (`ml-assistant/work/eval_v52_complete_assistant.mjs`):**
  - `test_locked.jsonl` (`920`): `65.00%` rules-only, `98.91%` classifier-only, **`99.13%` (`912/920`)** deployed hybrid, `72.75%` (`275/378`) exact slot extraction.
  - `test_v51_locked.jsonl` (`504`): `43.85%` rules-only, `98.21%` classifier-only, **`98.21%` (`495/504`)** deployed hybrid, `57.09%` (`161/282`) exact slot extraction.
  - End-to-end grounded workflow checks: **`32 / 32` (`100%`)**.
- **Previously Archived Live Previews & Reproduction Artifacts:**
  - Verified baseline failure reproduction screenshots (`artifacts/v5.2-repro/repro_caseA_degraded_zero_places.png`, `repro_caseB_same_session_after_setup.png`) and V5.2 acceptance screenshots (`artifacts/v5.2-design/screenshots/01..08_v52_*.png`).

## 3. Manual Source Review Coverage (Exact Files & Line Ranges Audited)
- Backend: `backend/ner/osm_pbf.py` (L1–150), `backend/ner/essential_services.py` (L1–150), `backend/ner/routing_engine.py` (L1–120), `backend/ner/ml_hazard_model.py` (L200–340), `backend/ner/telematics_ws.py` (L1–120), `backend/ner/data_files.py` (L1–20), `backend/migrations/001..006_*.sql`.
- Frontend: `frontend/src/turnByTurn.ts` (L1–150, L420–620), `frontend/src/MapCanvas.tsx` (L1–649), `frontend/src/components/RouteSheet.tsx` (L1–320), `frontend/src/components/MapHomeView.tsx` (L1–250), `frontend/src/components/JunctionDiagramSvg.tsx` (L1–117).
- Android: `android-gnss-companion/app/src/main/java/in/routeshield/gnss/MainActivity.kt` (L1–120).

## 4. Phase 0 Determination
The V5.2 baseline is clean, reproducible, and has resolved the earlier `DEGRADED_CONNECTION · 0 local places` crash. However, **10 concrete V6 capability gaps** (`V6-GAP-001` through `V6-GAP-010`, cataloged in [V6_DEFECT_REGISTER.md](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/V6_DEFECT_REGISTER.md)) must be built and verified to achieve **V6 Live Journey Intelligence & Public Release Qualification**: moving-map camera follow/heading rotation & completed/remaining route split, full route preview with map focus and automated playback, real-time distance/speed/clock-ETA HUD, multi-waypoint reroute preservation, real OSM traffic signals/junction dataset, genuine Wikimedia/KartaView corridor imagery coverage audit, 14-layer clustered Nearby Services map UI, ETA-indexed live Open-Meteo corridor weather & assistant weather intent, auto reconnect incremental refresh, and sustained soak + chaos + stress testing.
