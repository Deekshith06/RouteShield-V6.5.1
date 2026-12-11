# RouteShield NER — Final Release Manifest

**Branch:** `dev/public-release`  
**Preserved Original Baseline:** `bcd35d6`  
**Distribution Archive:** `RouteShield_NER_Public_Demo_Release_Final.zip` (checksum verified in `RouteShield_NER_Public_Demo_Release_Final.zip.sha256`)  
**Release Classification:** **Public Research / Demo Release** (`Apache-2.0` code / source-attributed open geodata; Field Pilot & Certified Emergency Dispatch remain **`BLOCKED`**; unrestricted public internet DB exposure requires explicit owner acceptance of residual unpatched Debian `CVE-2026-6653`).

---

## 1. Included Subsystems & Core Artifacts

1. **Backend API & Geospatial ML Engine ([`backend/`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/)):**
   - FastAPI + asyncpg PostgreSQL 16/PostGIS/pgRouting engine (`ner/main.py`, `ner/db.py`, `ner/security.py`, `ner/ml_hazard_model.py`, `ner/ingest_ner_geodata.py`, `ner/routing_engine.py`, `ner/regions.py`).
   - Consolidated SQL migrations (`backend/migrations/001..005_*.sql`) and least-privilege DB roles (`backend/schema.sql`, `backend/database/roles.sql`).
   - Hardened `backend/Dockerfile` (`python:3.12-slim-trixie`, non-root `uid=10001`, `0` Python CVEs, `0` CRITICAL) and `backend/postgres.Dockerfile` (`postgres:16-trixie`, multi-stage `gosu@29b939aa5bd4` compiled with `golang:alpine` -> **`0` `gosu` CVEs**, runtime `/etc/ssl/private/ssl-cert-snakeoil.key` deleted).
   - Automated pytest suite (`backend/tests/`): **`57 passed`** (live PostGIS `ner_fresh`, `-W error::DeprecationWarning`).
2. **Frontend & Offline Routing PWA ([`frontend/`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/)):**
   - React + TypeScript + MapLibre GL JS + Web Worker offline Dijkstra (`src/App.tsx`, `src/FieldReporterPWA.tsx`, `src/OfflineNavigation.tsx`, `src/routingWorker.ts`, `src/offlineStorage.ts`, `src/snapToFix.ts`).
   - Hardened `frontend/Dockerfile` (`caddy:2.11-alpine`, non-root `uid=10001`, `cap_net_bind_service=+ep`, `0` Alpine OS CVEs, `0` CRITICAL).
   - `tsc --noEmit && vite build` (`24` PWA precache entries), **`23 passed`** across `6` Vitest files, `npm audit --omit=dev` **`0` vulnerabilities**, cross-browser Playwright (`Chromium`, `Firefox`, `WebKit`) + E2E offline workflow passing (`0` CSP/page errors, `0` critical/serious `axe-core`).
3. **Android GNSS Companion ([`android-gnss-companion/`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/)):**
   - Kotlin app (`in.routeshield.gnss`, `MainActivity.kt`, `GnssTelemetryBridge.kt`, `TelemetrySessionClient.kt`, `data_extraction_rules.xml`, `backup_rules.xml`).
   - Gradle `lintDebug` (`23 -> 5` warnings; **`0` security warnings**, `0` errors), `testDebugUnitTest`, and `assembleDebug` (`51` tasks `BUILD SUCCESSFUL`), plus live **Android 14 Emulator (`emulator-5554`)** E2E verification.
   - Separate Debug APK: `android-gnss-companion/app/build/outputs/apk/debug/app-debug.apk` (SHA-256 `f4f90bd5e7cb8e622cae31041b562178c660c8096da180e756a15c2e70ee54c5` — must stay distinct from any operator-signed release APK). Physical phone GNSS/NavIC RF remains **`BLOCKED`**.
4. **Trained Hazard Model & Portable Geodata Inputs ([`data/`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/)):**
   - Verified trusted artifacts (`hazard_manifest.json`, `hazard_bundle.skops`, `hazard_bundle.joblib`, `hazard.ubj`) and compact reference raw inputs (`data/raw/nasa_glc_coolr.csv`, `data/raw/era5_ner_2007_2017.json`, `data/raw/ner_road_midpoints.json`). *(Large raw PBF/SRTM/ADM geojson files excluded from ZIP per portable distribution sizing and attributed in `DATA_LICENSES.md`).*
5. **Production Deployment, Operations & Security Clearances (`deploy/`, `scripts/`, `docs/`):**
   - Caddy TLS config (`deploy/caddy/Caddyfile.prod`), Compose production overlay (`compose.prod.yaml`), backup/restore (`scripts/backup_and_restore.sh` verified `71,129` edges / `12` restrictions / `v5`), migration runner (`scripts/migrate.py`), clean-room Docker & HTTPS TLS staging verifiers, and complete security/deployment docs ([`docs/RESIDUAL_SECURITY_RISK_REGISTER.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/RESIDUAL_SECURITY_RISK_REGISTER.md), [`docs/PUBLIC_DEPLOYMENT_CHECKLIST.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/PUBLIC_DEPLOYMENT_CHECKLIST.md), [`docs/KNOWN_LIMITATIONS.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/KNOWN_LIMITATIONS.md)).
6. **Verified Visual Media & Scan Artifacts (`artifacts/`):**
   - Route/mobile screenshots (`artifacts/screenshots/*.png`), UI demo video (`artifacts/public-release/demo/routeshield_walkthrough.mp4`), Playwright & emulator verification JSONs, and Trivy/Gitleaks/Semgrep reports (`artifacts/security-scans/`).
