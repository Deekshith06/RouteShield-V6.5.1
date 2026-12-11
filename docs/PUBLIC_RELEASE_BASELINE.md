# RouteShield NER — Public Release Baseline Record

**Audit Date:** 2026-11-27  
**Branch:** `dev/public-release` (created from `dev/routeshield-ner` @ `5f2f40be0d7ca4449afb842cc5cf9170d689a5c4`)  
**Preserved Baseline Commit (`main`):** `bcd35d6`  
**Audit Artifacts Directory:** [`artifacts/public-release/baseline/`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/public-release/baseline/)

---

## 1. Repository & Distribution Identity Verification

| Artifact | SHA-256 / Commit | Contents & Relationship |
|---|---|---|
| Git `dev/public-release` base (`5f2f40b`) | `5f2f40be0d7ca4449afb842cc5cf9170d689a5c4` | Canonical working tree baseline before public-release hardening |
| `RouteShield_NER_Shareable.zip` | `bdc020b4c0ecb54c58407778400290bebe93ded714d25278ac50cc67ba9dd46f` | 289 ZIP entries, 237 files; `diff -rq` vs repo showed zero handwritten/config differences |
| `RouteShield_NER_Release_Candidate.zip` | `3edf7424238a1f57e8615aa759a3b248f823cee9d74cbfc6ccc39427ab2f582b` | Prior ~52 MB archive; delta vs shareable zip consists only of excluded `artifacts/backups/*.dump` and server logs |
| `data/hazard_bundle.joblib` | `9e2ee1d916e705ec94b307d9eb796d0b610106aae1d4eb2ada7005c118b176c9` | Preserved trained Random Forest hazard model artifact (5.70 MB) |
| `data/hazard.ubj` | `3d3da8016bdf368d976bb79def1665d2b64bb30f353aadae0cf47ee0e4902a1c` | Preserved trained XGBoost model artifact (228 KB) |

---

## 2. Baseline Verification Snapshot (Pre-Hardening)

| Check | Outcome | Evidence |
|---|---|---|
| Backend `pytest` | **46 passed, 1 warning** (`20.26s`) | [`artifacts/public-release/baseline/pytest.log`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/public-release/baseline/pytest.log) |
| Frontend `vitest run` | **20 passed across 5 files** (`1.13s`) | [`artifacts/public-release/baseline/frontend.log`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/public-release/baseline/frontend.log) |
| Frontend `npm run build` (`tsc --noEmit && vite build`) | **Passed** (`24` PWA precache entries, `sw.js` emitted) | [`artifacts/public-release/baseline/frontend.log`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/public-release/baseline/frontend.log) |
| Handwritten / config source inventory | `13,663` tracked handwritten/test/config lines (excluding data/docs/node_modules/dist) | Baseline filesystem check |
| Local PostgreSQL test instance (`routeshield-test-pg`) | Running on `127.0.0.1:55432` (PG16 + PostGIS + pgRouting) | Docker container inspect |

---

## 3. Environment Tooling Inventory & Missing Scanner Baseline

| Category | Available in Environment | Missing at Baseline (To Install or Record) |
|---|---|---|
| Python / Node | Python `3.12.14` (`backend/.venv`), Node `v22`, `uv`, `uvx` | `skops`, `onnxmltools`/`skl2onnx`/`onnxruntime`, `cyclonedx-bom`, `jsonschema` |
| Static / Supply-Chain | `ruff 0.17.6`, `pip-audit 2.10.1` (`uvx`), `npm audit`, Playwright `1.65.1` (Chromium) | `trivy`, `gitleaks`, `semgrep`, Playwright `firefox`/`webkit` |
| Android Toolchain | `/opt/homebrew/bin/sdkmanager`, `/opt/homebrew/bin/adb` | Java JDK & `gradle` (sdkmanager failed without Java Runtime), Android SDK platforms/build-tools, Gradle wrapper |
| Hardware / External | Docker PG16 (`routeshield-test-pg`) | Physical Android GNSS device (`adb devices` empty), prospective field highway log (`BLOCKED`) |

---

## 4. Owner Decisions Locked Before Public Release Hardening

1. **Source License (`PUBLIC-016`):** **Apache-2.0** for RouteShield NER source code (strictly separate from OSM/Geofabrik ODbL, geoBoundaries CC BY 4.0, Copernicus DEM/ERA5, NASA COOLR CC0, and Open-Meteo non-commercial/commercial API terms documented in `THIRD_PARTY_NOTICES.md` & `DATA_LICENSES.md`).
2. **Field Incident Reporting Policy (`PUBLIC-002`):** **Authenticated operators only** (`field_reporter` / `dispatcher` / `reviewer` / `admin` sessions required on `POST /api/v1/incidents`; no anonymous public write queue).
3. **Public Deployment Target (`Stage 2`):** **Self-hosted Docker Compose + Caddy automatic TLS**, with explicit `trusted_proxies` configuration when fronted by an upstream cloud load balancer.
