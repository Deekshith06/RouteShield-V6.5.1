# RouteShield NER — Public Release Defect Register

**Audit Date:** 2026-11-27  
**Baseline:** `5f2f40b` / `RouteShield_NER_Shareable.zip` -> Target Branch: `dev/public-release`

Every finding below follows mandatory **Defect -> Root Cause -> Target Fix -> Break-Before-Fix -> Verification Gate** discipline.

| Defect ID | Severity | Title | Primary Affected Files | Target Stage & Status |
|---|---|---|---|---|
| **PUBLIC-001** | Critical | Unauthenticated Live Telemetry Leak (`/api/v1/telemetry/live`) | `backend/ner/main.py`, `frontend/src/useTelematics.ts` | Open (Stage 3) |
| **PUBLIC-002** | Critical | Unauthenticated Incident Reporting & Offline Auth Outbox | `backend/ner/main.py`, `backend/migrations/004_*.sql`, `frontend/src/db.ts`, `FieldReporterPWA.tsx` | Open (Stage 3/11) |
| **PUBLIC-003** | Critical | In-Memory Ephemeral Session Revocation & Missing Persistent Users/Sessions | `backend/ner/security.py`, `backend/migrations/004_*.sql`, `backend/schema.sql` | Open (Stage 1/3) |
| **PUBLIC-004** | High | Deterministic Username Salt & Weak Default/Dev Secret Fallback | `backend/ner/security.py`, `.env.example`, `compose.yaml` | Open (Stage 3) |
| **PUBLIC-005** | High | Unversioned Offline Tile Cache & Partial Map-Pack Swap | `frontend/src/offlineStorage.ts`, `frontend/src/sw.ts`, `frontend/src/OfflineNavigation.tsx` | Open (Stage 5) |
| **PUBLIC-006** | Medium | Way-Via Turn Restrictions & Edge Entry/Exit OSM ID Truncation | `backend/ner/osm_pbf.py`, `backend/ner/routing_engine.py`, `backend/ner/main.py`, `frontend/src/offlineRouter.ts` | Open (Stage 6) |
| **PUBLIC-007** | High | Routing Worker Saturation Under Concurrent Requests (84% 503 at `c=50`) | `backend/ner/routing_engine.py`, `backend/ner/main.py` | Open (Stage 7) |
| **PUBLIC-008** | High | Unbounded In-Memory Rate Limiter, Proxy IP Trust & Missing Endpoint Throttles | `backend/ner/security.py`, `backend/ner/main.py`, `backend/ner/telematics_ws.py` | Open (Stage 3) |
| **PUBLIC-009** | Critical | Unverified `joblib.load` Pickle Deserialization Without Manifest Integrity | `backend/ner/ml_hazard_model.py`, `backend/ner/hazard_training.py`, `data/hazard_manifest.json` | Open (Stage 8) |
| **PUBLIC-010** | Medium | Non-Buildable Android GNSS Companion Source Stub | `android-gnss-companion/*` | Open (Stage 9) |
| **PUBLIC-011** | High | Backup Script Without Isolated Restore Verification or Corrupt-Dump Test | `scripts/backup_and_restore.sh` | Open (Stage 10) |
| **PUBLIC-012** | High | CI Lacking Live PostgreSQL/PostGIS Migration & Least-Privilege Execution | `.github/workflows/ci.yml`, `scripts/migrate.py` | Open (Stage 10/15) |
| **PUBLIC-013** | Critical | Telemetry Spoofing Without Device Enrollment, Ownership, or Anti-Replay | `backend/ner/main.py`, `backend/migrations/004_*.sql` | Open (Stage 3) |
| **PUBLIC-014** | High | Frontend Session Expiry Recovery, Logout Cleanup & Account-Scoped Outbox | `frontend/src/{api,db,Dashboard,FieldReporterPWA,OfflineNavigation}.ts*` | Open (Stage 11) |
| **PUBLIC-015** | Medium | Stale Documentation & Missing `ner_road_midpoints.json` Regeneration Step | `backend/ner/ingest_ner_geodata.py`, `README.md`, `INSTALLATION_GUIDE.md` | Open (Stage 8/17) |
| **PUBLIC-016** | High | Missing OSS `LICENSE`, Conflicting Data Attribution (`CC BY 2.5 IN` vs `CC BY 4.0`) & Privacy Docs | `LICENSE`, `ingest_ner_geodata.py`, `THIRD_PARTY_NOTICES.md`, `DATA_LICENSES.md`, `PRIVACY_POLICY.md`, `TERMS_OF_USE.md` | Open (Stage 4/16/17) |
