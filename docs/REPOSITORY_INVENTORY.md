# Repository Inventory — RouteShield NER

**Generated:** 2026-11-26  
**Baseline Commit:** `bcd35d6` (`main`)  
**Total Baseline Files:** 54 (plus `artifacts/baseline/file_checksums.sha256` on `dev/routeshield-ner`)

---

## 1. Runtime & Build Manifests

| Component | Path | Purpose | Key Technologies / Versions |
|---|---|---|---|
| Orchestration | `compose.yaml` | 5-service stack (`db`, `api`, `ingest`, `weather`, `web`) | Docker Compose |
| Environment template | `.env.example` | Required secrets & origins template | PostgreSQL passwords, `NER_REVIEW_TOKEN`, `NER_GATEWAY_USER`, `OPENTOPOGRAPHY_API_KEY` |
| Backend runtime | `backend/requirements.txt` | Python 3.11+ production deps | `fastapi>=0.115`, `uvicorn>=0.34`, `pydantic>=2.10`, `asyncpg>=0.30`, `SQLAlchemy>=2.0`, `GeoAlchemy2>=0.17`, `networkx>=3.4`, `osmnx>=2.0`, `rasterio>=1.4`, `pyproj>=3.6`, `shapely>=2.0`, `scikit-learn>=1.6`, `xgboost>=2.1`, `scipy>=1.14`, `Pillow>=11,<13`, `mapbox-vector-tile>=2.2` |
| Backend test deps | `backend/requirements-test.txt` | Python test runner | `pytest>=8.3,<10` |
| Frontend manifest | `frontend/package.json` | Node >=20.19 SPA + PWA build | `react@18.3.1`, `maplibre-gl@6.19.0`, `react-map-gl@^8.0.4`, `dexie@^4.0.11`, `workbox-precaching@^7.3.0`, `workbox-routing@^7.3.0`, `vite@^6.3.5`, `vite-plugin-pwa@^1.0.0`, `typescript@^5.8.3`, `tailwindcss@^3.4.17` |

---

## 2. Entry Points

| Layer | Entry Point | Role |
|---|---|---|
| Backend HTTP & WS API | `backend/ner/main.py` (`app`) | FastAPI lifecycle, upload size guard, REST routes, MVT tiles, WebSocket `/ws/telematics` |
| Geodata Ingestion CLI | `backend/ner/ingest_ner_geodata.py` (`main`) | geoBoundaries ADM2 + OSMnx road graph + OpenTopography SRTMGL1 slope/elevation -> PostGIS |
| ML Training & Weather CLI | `backend/ner/ml_hazard_model.py` (`main`) | `train` (synthetic XGBoost -> `hazard.ubj`), `refresh`, `serve` (Open-Meteo 0.25° loop) |
| Benchmark Tool | `backend/tools/benchmark_routes.py` (`main`) | Warm/cold `/api/v1/route` corridor p50/p95 sampler |
| Frontend App Shell | `frontend/src/main.tsx` | Registers Workbox SW, starts foreground sync, routes `/` (`Dashboard`) vs `/field-report` (`FieldReporterPWA`) |
| Service Worker | `frontend/src/sw.ts` | Workbox precache, navigation route (`/`, `/field-report`), cached MVT tile serving, Background Sync `ner-incident-outbox` |
| Reverse Proxy Gateway | `frontend/Caddyfile` | Basic Auth, security headers, 924 KB upload limit, reverse proxy to `api:8000` |
| Database Init & Migrations | `backend/schema.sql`, `backend/database/20-roles.sh`, `backend/database/roles.sql`, `backend/migrations/001_batches_1_2.sql` | PostGIS/pgRouting schema, triggers, views, least-privilege roles (`ner_web`, `ner_ingest`, `ner_weather`) |

---

## 3. Complete File Inventory & Baseline SHA-256 Checksums

All 54 original baseline files and their SHA-256 checksums are recorded verbatim in `artifacts/baseline/file_checksums.sha256`.

| Area | Files | Notes |
|---|---|---|
| Root | `.env.example`, `.gitignore`, `README.md`, `compose.yaml` | No `.env`, no `data/`, no `cache/` present |
| Backend core | `backend/ner/__init__.py`, `config.py`, `contracts.py`, `data_files.py`, `ingest_ner_geodata.py`, `main.py`, `ml_hazard_model.py`, `models.py`, `routing_engine.py`, `telematics_ws.py` | `models.py` (SQLAlchemy ORM) is unused at runtime; runtime queries use raw `asyncpg` SQL |
| Backend DB & infra | `backend/schema.sql`, `backend/database/roles.sql`, `backend/database/20-roles.sh`, `backend/migrations/001_batches_1_2.sql`, `backend/Dockerfile`, `backend/postgres.Dockerfile`, `backend/pytest.ini`, `backend/requirements.txt`, `backend/requirements-test.txt` | `pgr_effective_edges` view exists in SQL, but routing runs in Python NetworkX |
| Backend tests & tools | `backend/tests/test_audit_fixes.py`, `backend/tools/benchmark_routes.py` | 10 pytest tests (7 unit, 3 PostGIS) |
| Frontend | `frontend/index.html`, `package.json`, `package-lock.json`, `postcss.config.cjs`, `tailwind.config.ts`, `tsconfig.json`, `vite.config.ts`, `Dockerfile`, `Caddyfile`, `.dockerignore`, `public/icon.{svg,192.png,512.png}`, `src/{api.ts,Dashboard.tsx,db.ts,FieldReporterPWA.tsx,main.tsx,MapCanvas.tsx,styles.css,sw.ts,ui.tsx,useTelematics.ts}` | No frontend automated tests |
| Documentation | `docs/BATCH_1_2_RELEASE.md`, `docs/BATCHES_3_5_RELEASE.md`, `docs/BUG_SWEEP.md`, `docs/CAPSTONE.md`, `docs/VERIFICATION.md` | Prior assistant release notes |
| Datasets & Models | **None present** | `data/hazard.ubj`, `data/srtm/*`, `data/india-adm2.geojson`, `data/osm-cache/*` absent |
