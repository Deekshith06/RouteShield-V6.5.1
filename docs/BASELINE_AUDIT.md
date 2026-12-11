# Phase 0 Baseline Audit — RouteShield NER

**Audit Date:** 2026-11-26  
**Repository Path:** `/Users/deekshith/Downloads/Chrome/ner-logistics 2`  
**Git Baseline:** Branch `main` (`bcd35d6`), development branch `dev/routeshield-ner`  
**Codebase Index:** `codebase-memory-mcp` project `Users-deekshith-Downloads-Chrome-ner-logistics-2` (559 nodes, 1,753 edges, 0 unusable files)

---

## 1. Executive Summary

The repository at `ner-logistics 2` (54 baseline files, matching `NER_Logistics_Bugfixed.zip`) is a cleanly structured full-stack prototype comprising a FastAPI + PostgreSQL/PostGIS/pgRouting + NetworkX + XGBoost backend and a React 18 + TypeScript + Vite + MapLibre GL + Dexie + Workbox PWA frontend behind a Caddy 2.10.2 Basic-Auth gateway.

However, against the **RouteShield NER** production and research specification (Phases 1–13), the baseline repository covers only a narrow central/southern Northeast India corridor (`BOUNDS = (90.9, 23.2, 94.65, 26.65)`), uses **100% synthetic ML training labels** (`ml_hazard_model.py:synthetic_history`), contains **no bundled datasets, trained model (`hazard.ubj`), or database seed**, lacks **offline routable graphs, turn-by-turn navigation, map matching/dead reckoning, GNSS diagnostics, camera Snap-to-Fix, RBAC/audit logging, and frontend automated tests**, and has **42 known CVEs in `Pillow 12.3.0`** flagged by `pip-audit`.

**Technology Readiness Level (Baseline Actual):** **TRL 3 (Experimental Proof-of-Concept on Unverified/Fixture Scope)** — core routing, schema, and offline report outbox code exist and 7 unit tests pass, while live PostGIS integration, full NER ingestion, real-world ML validation, offline routing/navigation, and physical-device GNSS verification remain unverified or unimplemented in the baseline environment.

---

## 2. Baseline Execution Results (Observed)

| Check | Command | Exit | Result Summary | Evidence File |
|---|---|---|---|---|
| Python syntax check | `python3 -m compileall -q backend` | 0 | All Python modules compile cleanly | — |
| Backend unit tests | `backend/.venv/bin/python -m pytest -v` | 0 | **7 passed, 3 skipped** (`@pytest.mark.postgis` skipped because `NER_TEST_DATABASE_URL` is unset) | `artifacts/baseline/pytest_baseline.log` |
| OpenAPI generation | `PYTHONPATH=backend backend/.venv/bin/python -c "...app.openapi()"` | 0 | 8 HTTP paths exported (`/api/v1/status`, `/route`, `/district-connectivity`, `/roads`, `/incidents`, `/incidents/{report_id}`, `/offline-tiles`, `/tiles/{z}/{x}/{y}.pbf`) | `artifacts/baseline/openapi_baseline.log` |
| Frontend install & build | `npm ci && npm run build` (`tsc --noEmit && vite build`) | 0 | TypeScript strict check + Vite bundle passed; Workbox generated `dist/sw.js` with **23 precache entries** (1777.52 KiB) | `artifacts/baseline/frontend_build_baseline.log` |
| Node dependency audit | `npm audit --json` | 0 | **0 vulnerabilities** across 511 dependencies (74 prod, 438 dev, 53 optional) | `artifacts/baseline/npm_audit_baseline.json` |
| Python dependency audit | `uvx pip-audit -r backend/requirements.txt --format json` | 1 | **42 known vulnerabilities** in **`pillow 12.3.0`** (all fixed in `13.0.0`; `requirements.txt` allows `Pillow>=11,<13`) | `artifacts/baseline/pip_audit_baseline.json` |
| Python linting | `uvx ruff check backend` | 1 | 22 lint findings (`I001` import sorting, `SIM117`, `SIM102`, `TRY004`, `RUF007`, `UP012`, `B023` false-positive/style warning) | `artifacts/baseline/ruff_baseline.log` |
| Python SAST | `uvx bandit -r backend/ner -f json` | 0 | 2 low-severity findings (`B101` `assert` in `routing_engine.py:329,338`), 0 medium, 0 high | `artifacts/baseline/bandit_baseline.json` |
| Docker / PostGIS runtime | `docker info`, `which postgres` | — | Docker daemon **not running**; Homebrew `postgresql@18` installed without `postgis`/`pgrouting` extensions | — |

---

## 3. Line-by-Line Code Review Findings

### 3.1 Security & Privacy Findings
1. **High/Critical Dependency Vulnerability (`backend/requirements.txt:18`):** `Pillow>=11,<13` resolved to `12.3.0`, which carries **42 documented CVEs** (including heap buffer over-reads/use-after-free and OOB writes in decoders) remediated in `Pillow 13.0.0`.
2. **Authentication & Authorization Model (`frontend/Caddyfile:10-12`, `backend/ner/main.py:87-92,365-370`):**
   - Only a single shared HTTP Basic Auth credential exists at the Caddy gateway; FastAPI has no user authentication, session management, or RBAC (`dispatcher`, `field_engineer`, `reviewer`, `admin`).
   - `PATCH /api/v1/incidents/{report_id}` uses a single shared static header `X-Review-Token` (`NER_REVIEW_TOKEN`).
   - `POST /api/v1/incidents` has no app-level authentication if Caddy is bypassed or a gateway credential is shared across field reporters.
   - `allows_origin` (`main.py:79-84`) allows requests with `origin is None` (standard for non-browser API clients, but unsafe if relied on as an auth boundary) and compares against `http://{host}` / `https://{host}` when `NER_PUBLIC_ORIGIN` is unset.
   - No rate limiting on `/api/v1/route`, `/api/v1/incidents`, or `/ws/telematics`, no CSP header in `Caddyfile`, and no immutable audit log table for review/closure mutations.
3. **Assert Statements in Production Code (`backend/ner/routing_engine.py:329,338`):** `assert self.snapshot is not None` is stripped under `python -O` (`B101`).

### 3.2 Correctness, Reliability & Performance Findings
1. **Geographic Bounds Exclude Major NER States (`backend/ner/config.py:15`, `frontend/src/api.ts:10`):**
   - `BOUNDS = (90.9, 23.2, 94.65, 26.65)` completely omits **Sikkim** (~88.0–88.9°E, 27.0–28.1°N), **most of Arunachal Pradesh** (Itanagar ~93.61°E, 27.08°N is outside), **southern Tripura** (< 23.2°N), **western Assam** (< 90.9°E), and **upper Assam / eastern Nagaland / eastern Manipur** (> 94.65°E).
   - `HUBS` includes only 7 cities (Guwahati, Shillong, Silchar, Dimapur, Kohima, Imphal, Aizawl); **Itanagar, Agartala, and Gangtok** are missing.
2. **Concurrency / Race Defect in `ScenarioCache` (`backend/ner/main.py:208-213`, `backend/ner/routing_engine.py:192-210`):**
   - `state.scenario_cache` is mutated on `Runtime` without an asyncio lock; if `snapshot` expires and refreshes under concurrent requests, an older request can overwrite `state.scenario_cache` back to an older `Snapshot`, causing redundant recomputation.
   - `ScenarioCache.evaluate()` holds `self.lock` (a `threading.Lock`) while running `score_edges()` across the entire graph, blocking other concurrent worker threads requesting different rainfall values.
3. **Frontend Map Animation Re-Render Loop (`frontend/src/MapCanvas.tsx:96-101`):**
   - `setInterval(() => setPulse(current => (current + 1) % 20), 90)` triggers ~11 React re-renders per second of the entire `OperationsMap` tree (markers, sources, layers), degrading mobile/low-end device performance and battery life.
4. **Incident Timestamp Conflation (`frontend/src/FieldReporterPWA.tsx:160`):**
   - `reported_at` is set to save time (`new Date().toISOString()`) instead of recording separate `position_timestamp` and `report_timestamp`, and `location_source` / `position_accuracy` are not sent to the backend.
5. **Terrain Slope NaN Boundary Propagation (`backend/ner/ingest_ner_geodata.py:116-117`):**
   - `np.gradient(elevation)` propagates NaN voids into neighboring finite cells, shrinking valid terrain coverage near SRTM voids.
6. **Non-Resumable Upstream Downloads (`backend/ner/ingest_ner_geodata.py:74-103,234-250`):**
   - SRTM and geoBoundaries downloads have no HTTP `Range` resumption, retry/backoff on transient 429/5xx, or manifest checksum tracking.

### 3.3 Verification & Claims Integrity
- `docs/VERIFICATION.md` and `docs/BATCHES_3_5_RELEASE.md` claim earlier Chromium and PGlite checks, **none of which have raw logs or artifacts present in this repository**. Per Phase 0 rules, those prior claims are not treated as verified baseline evidence.
- No frontend unit test runner (`vitest`) or browser test harness (`playwright`) is configured in `frontend/package.json`.
