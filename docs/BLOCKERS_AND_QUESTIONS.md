# Blockers and Open Questions (Phase 0)

## 1. Environment & Infrastructure Blockers

| ID | Blocker | Impact | Reversible Mitigation / Path Forward |
|---|---|---|---|
| BLK-01 | **Docker daemon stopped**; Homebrew `postgresql@18` lacks `postgis` and `pgrouting` extensions | Blocks live PostGIS schema/migration/trigger testing (`test_audit_fixes.py` 3 skipped tests) and `compose.yaml` validation | Start Docker Desktop (`open -a Docker`) or install `postgis` + `pgrouting` via Homebrew, or use an isolated PostGIS container |
| BLK-02 | **`OPENTOPOGRAPHY_API_KEY` not provided** | `ingest_ner_geodata.py` cannot download NASA SRTMGL1 tiles without an API key | Either user supplies a free OpenTopography API key, OR Phase 1 adds an open, unauthenticated Copernicus DEM GLO-30 / AWS Terrain Tiles / USGS SRTM source alongside OpenTopography |
| BLK-03 | **No physical smartphone / Android GNSS hardware attached** | Phase 4 physical-device GNSS verification (Wi-Fi & cellular disabled, raw GNSS / `GnssStatus`) cannot be executed from a headless terminal alone | Implement browser GPS diagnostics + optional Android diagnostic companion / trace importer; mark physical-device GNSS verification `BLOCKED` until user runs or connects a physical Android device |
| BLK-04 | **Camera Snap-to-Fix reference imagery (Phase 8)** | No lawfully licensed, georeferenced Northeast India street-level reference dataset exists in the repo | Research open licensing of KartaView/Mapillary/Wikimedia in Phase 8; if unavailable or restricted, keep Snap-to-Fix gracefully disabled per Rule 14 & Phase 8 gate |

---

## 2. Focused Questions for the User (Materially Affecting Architecture, Licensing & Scope)

1. **Docker / PostGIS Test Environment:** May we start Docker Desktop (or install `postgis` + `pgrouting` via Homebrew) so the real PostgreSQL 16 + PostGIS + pgRouting integration suite, migrations, and benchmarks execute against a live database?
2. **DEM Data Source (`OPENTOPOGRAPHY_API_KEY`):** Do you have an OpenTopography API key you'd like to configure locally, or should Phase 1 integrate an unauthenticated open-licensed 30m DEM (such as AWS Open Data Copernicus DEM GLO-30) as a primary/fallback source alongside OpenTopography?
3. **Authentication & RBAC Architecture (Phase 12):** The current stack relies on a single shared Caddy Basic Auth login plus a static `X-Review-Token` header. Should we add FastAPI-level user authentication & role-based access control (`dispatcher`, `field_engineer`, `reviewer`, `admin` with hashed passwords/tokens and audit logs) while keeping Caddy as the optional reverse proxy?
4. **Prior Archive (`RouteShield_NER_Showcase_RC.zip`):** We noticed `RouteShield_NER_Showcase_RC.zip` (dated Nov 24) alongside `ner-logistics 2` / `NER_Logistics_Bugfixed.zip` (dated Nov 26) in `Downloads/Chrome`. Confirm we should treat `ner-logistics 2` as the sole authoritative baseline and build all phases cleanly on top of it (ignoring the older showcase RC except where explicitly requested).
5. **Physical Android Device for GNSS Verification (Phase 4):** Do you have an Android smartphone available to run the optional GNSS diagnostics companion / offline field test later, or should physical-device field verification be formally recorded as `BLOCKED` pending physical hardware?
