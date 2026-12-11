# RouteShield NER — Public Release Readiness Checklist

**Branch:** `dev/public-release`  
**Release Classification:** **Public Research / Demo Release** (`Apache-2.0` Source License)  
**Audit Date:** 2026-11-27

| # | Gate / Requirement | Status | Verification Evidence |
|---|---|---|---|
| 1 | Repository & archive identity reconciliation (`5f2f40b` vs `RouteShield_NER_Shareable.zip`) | **PASS** | [`docs/PUBLIC_RELEASE_BASELINE.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/PUBLIC_RELEASE_BASELINE.md) |
| 2 | Public HTTPS / TLS reverse-proxy & security header config (`Caddyfile.prod`, `compose.prod.yaml`) | **PASS** | [`deploy/caddy/Caddyfile.prod`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/deploy/caddy/Caddyfile.prod), [`docs/DEPLOYMENT_PUBLIC.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/DEPLOYMENT_PUBLIC.md) |
| 3 | Zero-trust auth, persistent `user_sessions`, key rotation, per-user CSPRNG scrypt (`PUBLIC-001`..`004`) | **PASS** | `test_public_release_hardening.py` + `51 passed` backend `pytest` |
| 4 | Telemetry device enrollment, ownership & monotonic `seq_no` replay protection (`PUBLIC-013`) | **PASS** | `test_public_001_003_007_013_live_db_auth_persistence_devices_and_route_scaling` |
| 5 | Endpoint-wide LRU rate limits, trusted-proxy IP resolution & WebSocket caps (`PUBLIC-008`) | **PASS** | `test_public_008_bounded_limiter_eviction_and_trusted_proxy_ip`, `main.py` |
| 6 | Privacy-by-design, DPDP Act 2023 notice, `no-store` cache headers (`Stage 4`, `PRIVACY_POLICY.md`) | **PASS** | [`PRIVACY_POLICY.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/PRIVACY_POLICY.md), [`FieldReporterPWA.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/FieldReporterPWA.tsx) |
| 7 | Versioned offline tile caches & atomic swap/GC (`PUBLIC-005`) | **PASS** | `publicRelease.test.ts`, `finalAuditRegressions.test.ts` |
| 8 | Way-via + node-via turn restrictions & multi-way `osm_ids` parity (`PUBLIC-006`) | **PASS** | `test_public_006_way_via_turn_restrictions_and_hgv_rules`, `publicRelease.test.ts` |
| 9 | Concurrent route singleflight coalescing & LRU cache (`PUBLIC-007`) | **PASS** | `50/50` (`c=50`) & `100/100` (`c=100`) HTTP 200 (`live_load_and_security.json`) |
| 10 | Manifest-verified ML artifact trust & pickle-free `skops` model (`PUBLIC-009`) | **PASS** | [`data/hazard_manifest.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/hazard_manifest.json), `test_public_009_model_tamper_fails_closed_before_load` |
| 11 | Complete buildable Android GNSS companion (`PUBLIC-010`) | **PASS (Build/Unit)** / **`BLOCKED` (Real GNSS)** | `gradle testDebugUnitTest assembleDebug` (`BUILD SUCCESSFUL`) |
| 12 | Isolated backup/restore verification + corrupt dump rejection (`PUBLIC-011`) | **PASS** | [`scripts/backup_and_restore.sh`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/backup_and_restore.sh) |
| 13 | Advisory-locked migration runner & PostGIS CI workflow (`PUBLIC-012`) | **PASS** | [`scripts/migrate.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/migrate.py), [`.github/workflows/ci.yml`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/.github/workflows/ci.yml) |
| 14 | Frontend session expiry recovery, Sign Out & account-scoped outbox (`PUBLIC-014`) | **PASS** | `publicRelease.test.ts`, `playwright_e2e_report.json` (`authenticatedSync: true`) |
| 15 | Legal, licensing, attribution & clean-room archive (`PUBLIC-015`, `PUBLIC-016`, `Stage 16`) | **PASS** | [`LICENSE`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/LICENSE), [`DATA_LICENSES.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/DATA_LICENSES.md), `RouteShield_NER_Public_Demo_Release_v2.zip` |
| 16 | Physical Android hardware GNSS & prospective NER highway field trials | **`BLOCKED`** | Hardware/field validation required post-release ([`docs/PUBLIC_RELEASE_KNOWN_LIMITATIONS.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/PUBLIC_RELEASE_KNOWN_LIMITATIONS.md)) |
