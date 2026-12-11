> **V6.5.0 runtime-remediation candidate — not publicly qualified.** See [V6.5 proof and blockers](docs/V65_RUNTIME_RECOVERY.md). Run `bash scripts/verify_v65_local.sh` for scoped tests; `python3 scripts/v65_runtime_preflight.py` for prerequisites.

> **V6.4.1 rechecked development candidate.** See [V6.4.1 evidence and limits](docs/V641_RECHECK_AND_PROOF.md). Run `bash scripts/verify_v641_local.sh`. Full integrated release gates remain blocked.

> **V6.3 development candidate — not public-release qualified.** See [current remediation proof and limitations](docs/V63_REMEDIATION_AND_PROOF.md) and [V6.3 setup](docs/V63_SETUP_AND_LIMITATIONS.md). Historical release claims below do not establish V6.3 readiness.

> **V6.2 partial remediation — NOT public-qualified.** Read [the local verification report](docs/V62_LOCAL_REMEDIATION_REPORT.md) and [setup/resource requirements](docs/V62_SETUP.md) first. Historical claims below relate to earlier releases.

# RouteShield NER — AI-Powered Logistics Intelligence & Disaster-Resilient Navigation

> **Release Classification:** Public Research & Demonstration Software ([`LICENSE`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/LICENSE), Apache-2.0)  
> **Safety Boundary:** RouteShield NER computes calibrated relative landslide susceptibility estimates and routing detours from historical catalogs, ERA5 reanalysis, Copernicus DEM terrain, and forecast APIs. **It is NOT certified for autonomous emergency dispatch or life-safety routing.**

---

## Core Architecture

- **Coverage:** All 8 North Eastern Region states (`Arunachal Pradesh`, `Assam`, `Manipur`, `Meghalaya`, `Mizoram`, `Nagaland`, `Sikkim`, `Tripura`), `123` geoBoundaries ADM2 districts, `71,129` imported PostGIS directed road edges (`100.0%` Copernicus 30m DEM & weather-scored), `12` NER-footprint OSM turn restrictions (`9` node-via + `3` way-via parsed from Geofabrik PBF), and `2,024` logistics facilities.
- **ML Landslide Hazard Model (`PUBLIC-009`):** Calibrated Random Forest trained on `467` NASA COOLR events (2007–2017) vs `1,868` spatiotemporally buffered NER road background points with 9 terrain/rainfall/monsoon features (Chronological ROC-AUC `0.9395`, PR-AUC `0.8901`, Spatial 8-State GroupKFold ROC-AUC `0.9020`). Shipped as manifest-verified pickle-free `data/hazard_bundle.skops` + `data/hazard_manifest.json`.
- **Zero-Trust Security & Privacy (`PUBLIC-001`..`004`, `008`, `013`, `014`):** PostgreSQL-backed persistent sessions & revocations (`user_sessions`, `users`), unique CSPRNG scrypt salts (`N=2^17` in prod), device enrollment + monotonic `seq_no` anti-replay on live telemetry, authenticated & owner-scoped incidents/telemetry, bounded rate limiters, trusted-proxy IP resolution, and DPDP Act 2023 alignment ([`PRIVACY_POLICY.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/PRIVACY_POLICY.md)).
- **Offline-First Navigation PWA (`PUBLIC-005`..`007`):** Versioned offline map tile caches (`ner-tiles-gen-*`) with SHA-256 graph pack verification, browser Web Worker admissible A* supporting node-via & way-via turn rules across all 6 routing modes, HMM map matching, bounded dead reckoning, and account-scoped IndexedDB incident outbox.
- **Native Android GNSS Companion (`PUBLIC-010`):** Complete Gradle Kotlin companion under [`android-gnss-companion/`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/) (`assembleDebug` + `testDebugUnitTest` verified; physical device satellite lock remains `BLOCKED` without attached hardware).

---

## Repository Layout

```text
ner-logistics 2/
├── backend/                  # FastAPI routing/API, OSM/DEM/ML pipeline, migrations 001..005, pytest suite
├── frontend/                 # React/Vite PWA, MapLibre GIS, Web Worker A*, Vitest suite
├── android-gnss-companion/   # Native Android Kotlin GnssStatus companion + Gradle project + JUnit tests
├── deploy/caddy/             # Production HTTPS Caddyfile (`Caddyfile.prod`)
├── scripts/                  # `migrate.py`, `backup_and_restore.sh`, load & Playwright suites
├── data/                     # `hazard_bundle.skops`, `hazard_bundle.joblib`, `hazard.ubj`, `hazard_manifest.json`, `raw/`
├── LICENSE                   # Apache-2.0 source license
├── DATA_LICENSES.md          # Upstream ODbL / CC BY 4.0 / Copernicus / COOLR / Open-Meteo license matrix
├── PRIVACY_POLICY.md         # Indian DPDP Act 2023 notice & retention rules
├── TERMS_OF_USE.md           # Public demo terms & commercial weather API disclaimer
├── SECURITY.md               # Vulnerability disclosure & production secret hardening rules
└── CHANGELOG.md              # Release changelog
```

---

## Quick Start (Development & Local Production Preview)

### 1. Environment Configuration
```sh
cp .env.example .env
# Populate distinct secrets: POSTGRES_PASSWORD, NER_WEB_DB_PASSWORD, NER_INGEST_DB_PASSWORD,
# NER_WEATHER_DB_PASSWORD, NER_REVIEW_TOKEN, and NER_SESSION_SECRET (>= 32 high-entropy chars).
```

### 2. Database Schema, Least-Privilege Roles & Advisory Migrations
```sh
docker compose up -d db
python scripts/migrate.py --database-url "postgresql://ner_admin:${POSTGRES_PASSWORD}@127.0.0.1:5432/ner" --check
```

### 3. Reproducible Data Ingestion, Road Midpoint Export & Model Verification
```sh
cd backend && source .venv/bin/activate
PYTHONPATH=. python -m ner.ingest_ner_geodata --region ner-all --export-midpoints
PYTHONPATH=. python -m ner.ml_hazard_model train-real
PYTHONPATH=. python -m ner.ml_hazard_model refresh
```

### 4. Running Backend, Frontend & Verified Production HTTPS Proxy
```sh
# Development stack (loopback Caddy HTTP Basic gateway)
docker compose --profile weather up -d

# Public HTTPS TLS stack (set NER_SITE_ADDRESS in .env)
docker compose -f compose.yaml -f compose.prod.yaml --profile weather up -d
```

See [`docs/DEPLOYMENT_PUBLIC.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/DEPLOYMENT_PUBLIC.md) for HTTPS/firewall rules, [`docs/OBSERVABILITY_AND_SLOS.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/OBSERVABILITY_AND_SLOS.md) for monitoring & backup restore verification (`scripts/backup_and_restore.sh`), and [`DATA_LICENSES.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/DATA_LICENSES.md) before commercial deployment (Open-Meteo requires a commercial subscription for commercial traffic).

**6.2.1 local verification:** See [five-pass audit](docs/V621_FIVE_PASS_AUDIT.md). This source candidate is not public-qualified.

### V6.4 candidate verification
Run `bash scripts/verify_v64_local.sh` for scoped checks. Full resource and runtime gates remain blocked; see [V6.4 evidence and limitations](docs/V64_REMEDIATION_AND_PROOF.md).


## V6.5.1 scoped provisioning remediation

See `docs/V651_REMEDIATION.md` and `artifacts/v651/`. Scoped verification passes 106 checks; full runtime remains blocked.
