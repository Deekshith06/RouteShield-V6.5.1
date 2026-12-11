# ADR-003: Pure-TypeScript Offline Web Worker A*, Map-Matching & RBAC Architecture

- **Status:** Accepted & Implemented (Phases 5–12)
- **Decisions:**
  1. **Web Worker Admissible A* Engine (`offlineRouter.ts` + `routingWorker.ts`):** Mirrors server `Snapshot.path` semantics (6 modes, vehicle weight/height/HGV constraints, `no_*`/`only_*` turn restrictions) on regional graph packs served via `GET /api/v1/offline-graph` with GZip transfer and canonical SHA-256 verification before IndexedDB promotion (`routeshield_offline_maps_v1`, isolated from `ner-field-reports` incident outbox).
  2. **HMM Map Matching & Bounded Dead Reckoning (`mapMatching.ts`):** Matches incoming browser/native fixes using perpendicular distance + bearing alignment + topological edge continuity, restricting dead reckoning to connected road geometry and capping drift at `60 s` / `200 m` before explicitly downgrading to `degraded_unlocalized`.
  3. **Application RBAC & Least-Privilege Postgres Roles (`security.py` + `roles.sql`):** Pairs PostGIS column-level protections (`ner_web` denied direct `incidents.photo` reads and `TRUNCATE`) with 7-role RBAC (`scrypt` hashed credentials + signed HMAC-SHA256 Bearer tokens), immutable `audit_logs`, sliding-window rate limiting, and strict CSP headers.
