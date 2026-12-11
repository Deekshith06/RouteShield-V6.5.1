# RouteShield NER — Public Release Audit & Qualification Report

**Date:** 2026-11-27  
**Branch:** `dev/public-release` (hardened from `5f2f40be0d7ca4449afb842cc5cf9170d689a5c4`)  
**Release Classification:** **QUALIFIED FOR PUBLIC RESEARCH / DEMO RELEASE** (`RouteShield_NER_Public_Demo_Release_v2.zip`)  
**Pilot / Life-Safety Boundary:** Controlled-pilot security controls (`PUBLIC-001`..`016`) implemented and verified; unattended emergency dispatch, physical Android hardware GNSS silicon reception, and prospective highway field validation remain **`BLOCKED`**.

---

## 1. Defect Closure Register (`PUBLIC-001`..`PUBLIC-016`)

| ID | Summary of Verification | Status |
|---|---|---|
| `PUBLIC-001` | `GET /api/v1/telemetry/live` rejects unauth (`401`) & Viewer/Reviewer (`403`), scopes `Driver`/`Field Engineer` to `owner_username`, sets `Cache-Control: no-store` | **CLOSED** |
| `PUBLIC-002` | `POST /api/v1/incidents` requires authenticated operator roles (`401`/`403` enforced), stamps server-side `reporter_username`; offline PWA preserves drafts across 401 expiry cleanly | **CLOSED** |
| `PUBLIC-003` | `users` + `user_sessions` tables added (`004_*.sql`), sessions survive `reset_auth_cache()`, `NER_SESSION_SECRETS` key rollover & `POST /api/v1/users/{username}/status` immediate suspension verified | **CLOSED** |
| `PUBLIC-004` | Unique CSPRNG 16-byte per-user salts (`hash_password`), `N=131072` (`maxmem=256MiB`) in production, `< 32`-byte secrets fail closed | **CLOSED** |
| `PUBLIC-005` | `offlineStorage.ts` & `sw.ts` isolate vector tiles in `ner-tiles-gen-{gen}-{region}-r{rev}-{nonce}` caches with atomic verification & obsolete cache pruning | **CLOSED** |
| `PUBLIC-006` | Recovered `96` way-via turn restrictions (`133` total PBF restrictions vs `37` previously) + full multi-way `osm_ids` parity in `routing_engine.py`, `main.py`, `offlineRouter.ts` | **CLOSED** |
| `PUBLIC-007` | Request singleflight coalescing & revision-keyed bounded LRU route cache raised concurrent `c=50` & `c=100` `POST /api/v1/route` from 16% -> **100% HTTP 200** | **CLOSED** |
| `PUBLIC-008` | `SlidingWindowLimiter` bounds keys (`max_keys=10,000`), `client_ip()` trusts forwarding headers strictly from `NER_TRUSTED_PROXIES`, endpoint-wide throttling & WS limits active | **CLOSED** |
| `PUBLIC-009` | Committed `data/hazard_manifest.json` enforced before model load (`ValueError` on tampered payload); pickle-free `hazard_bundle.skops` verified (`max_abs_diff = 2.22e-16`) | **CLOSED** |
| `PUBLIC-010` | Complete Gradle Android GNSS companion compiled via `gradle testDebugUnitTest assembleDebug` (`BUILD SUCCESSFUL in 1m 27s`, `41 tasks`) | **CLOSED** *(Hardware GNSS `BLOCKED`)* |
| `PUBLIC-011` | `scripts/backup_and_restore.sh` restores into isolated DB (`71,129` edges, `9` restrictions, `ext=t`, `invalid_geom=0`, migration v4) & rejects corrupt dumps non-zero | **CLOSED** |
| `PUBLIC-012` | `.github/workflows/ci.yml` executes PostGIS/pgRouting `scripts/migrate.py`, `roles.sql`, pytest, Vitest/build/audit, and Android Gradle verification | **CLOSED** |
| `PUBLIC-013` | `registered_devices` enrollment, operator ownership enforcement (`403` on wrong owner), and monotonic `seq_no` anti-replay (`409`) verified live | **CLOSED** |
| `PUBLIC-014` | Shared `authSession.ts` session lifecycle, Sign Out revocation, UI disclosure modal (`Notices`), `STALE PACK` warning, and `ownerUsername`-scoped IndexedDB outbox verified | **CLOSED** |
| `PUBLIC-015` | Added `--export-midpoints` (`ingest_ner_geodata.py`), updated `README.md`, `DEPLOYMENT_PUBLIC.md`, `OBSERVABILITY_AND_SLOS.md` | **CLOSED** |
| `PUBLIC-016` | Published Apache-2.0 `LICENSE`, harmonized `geoBoundaries CC BY 4.0`, `DATA_LICENSES.md`, `ATTRIBUTION.md`, `THIRD_PARTY_NOTICES.md`, `PRIVACY_POLICY.md`, `TERMS_OF_USE.md`, `SECURITY.md`, `CHANGELOG.md` | **CLOSED** |

---

## 2. Explicit Scope & Missing Tool Disclosure

- **External Scanners Not Installed Locally:** `trivy`, `gitleaks`, `semgrep`, and Playwright `firefox`/`webkit` browsers were not installed on the build host; static security, dependency CVE, XSS/SQLi/CSRF, and secret-pattern hygiene were verified via `ruff`, `bandit`, `pip-audit`, `npm audit --omit=dev`, `pytest`, and Chromium/axe-core.
- **Blocked Operational Evidence:** Physical Android GNSS hardware RF lock and prospective post-release NER field telemetry remain `BLOCKED` until field device deployment.
