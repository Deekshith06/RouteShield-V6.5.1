# RouteShield NER — Public Release Verification & Test Matrix

**Verification Execution Date:** 2026-11-27

| Suite / Gate | Scope Covered | Latest Observed Result |
|---|---|---|
| Backend `pytest` (`backend/tests/`) | Geodata, ML & tamper guard, 1,200+ multigraph routing checks, PostGIS incidents, 7-role RBAC, DB isolation, persistent sessions, devices, concurrent route coalescing | **51 passed, 1 warning** (`32.84s`) |
| Frontend `vitest run` (`frontend/src/*.test.*`) | GPS validation, HMM map matching, offline worker A* & way-via turn restrictions, versioned offline tile cache + GC, IndexedDB account-scoped outbox + 401 draft retention | **23 passed across 6 files** (`1.30s`) |
| Frontend Build (`tsc --noEmit && vite build`) | Strict TypeScript check, production bundle, Workbox `sw.ts` precache (`24` entries) | **PASS** (`0` TS/build errors) |
| Live Multi-Endpoint Load (`scripts/run_public_release_verification.py`) | Uvicorn (`ner_fresh`), `/healthz`, `GET /status` (`c=100`), `POST /route` (`c=50` & `c=100`), `GET /tiles` (`c=100`), `GET /offline-graph` (`c=20`), unauth probes (`401`) | **100% HTTP 200 across all load sweeps** (`route c=50: 50/50`, `c=100: 100/100`, `tiles c=100: 100/100`, `5xx: 0`) |
| Browser E2E & WCAG Accessibility (`scripts/run_phase13_playwright.mjs`) | Chromium desktop (`1440x900`) & mobile (`390x844`), `Notices` disclosure modal, offline pack download + offline Web Worker routing (`23.7 ms local`), offline draft + post-login sync (`Synced`), `axe-core` audit | **PASS** (`pageErrors: []`, `axeCriticalSerious: []`) |
| Android GNSS Companion (`android-gnss-companion/`) | Gradle 9.9.2 + AGP 8.5.2 + JDK 17 compilation + JUnit `TelemetryPacketValidatorTest` | **BUILD SUCCESSFUL** (`41 actionable tasks`, `1m 27s`) |
| Database Migrations (`scripts/migrate.py`) | Advisory-locked upgrade `ner_fresh`, `ner_test`, `ner_restored` -> v4 + clean `ner_mig_verify` `--init-schema` & `--check` | **PASS** (`[1, 2, 3, 4]` / `[2, 3, 4]`) |
| Backup & Restore (`scripts/backup_and_restore.sh`) | Dump `ner_fresh`, SHA-256 check, isolated `pg_restore`, PostGIS/pgRouting/geometry/row-count check (`71,129` edges, `9` restrictions), corrupt dump rejection | **PASS** (`invalid_geom=0`, `ext=t`, corrupt rejected non-zero) |
| Static & Dependency Audits | `ruff`, `bandit`, `pip-audit`, `npm audit --omit=dev` | **PASS (`0` findings / `0` CVEs)** |
