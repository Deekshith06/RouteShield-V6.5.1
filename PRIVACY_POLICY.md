# RouteShield NER — Privacy Policy (DPDP Act 2023 Aligned)

**Effective Date:** 2026-11-27  
**Applicability:** Public Research/Demo & Controlled Operator Instances of RouteShield NER

## 1. Purpose Limitation & Notice

RouteShield NER collects limited operational and diagnostic information solely for:
1. Authenticated operator access control and session auditability (`users`, `user_sessions`, `audit_logs`),
2. Road blockage and hazard report triage (`incidents` submitted by authenticated operators),
3. Enrolled device telemetry debugging (`registered_devices`, `live_telemetry_packets`), and
4. Offline disaster-routing research and map-pack caching on the user's browser (`IndexedDB` / `CacheStorage`).

## 2. Public Views vs. Operator Views

- **Unauthenticated endpoints** (`GET /api/v1/incidents`, `/api/v1/roads`, `/api/v1/route`, `/api/v1/landslides/historical`, `/api/v1/status`) **never** return personal names, operator usernames, reporter callsigns, witness notes, incident photographs, or private live device locations.
- **Authenticated endpoints** (`GET /api/v1/incidents/queue`, `GET /api/v1/telemetry/live`, `GET /api/v1/audit-logs`) enforce strict Role-Based Access Control (RBAC), device/operator ownership scoping, and `Cache-Control: no-store`.

## 3. Consent & Lawful Basis

In alignment with the **Digital Personal Data Protection (DPDP) Act, 2023**:
- Notice is surfaced directly in the UI before operator sign-in and incident submission.
- Browser geolocation (`navigator.geolocation`) and incident photographs are strictly opt-in user actions.
- No third-party advertising trackers, cross-site analytics cookies, or behavioral profiling scripts are used.

## 4. Storage Limitation & Retention Schedule

| Data Class | Storage Location | Retention / Erasure Policy |
|---|---|---|
| Expired `user_sessions` | PostgreSQL (`user_sessions`) | Automatically purged when older than 1 day (`POST /api/v1/admin/retention-purge`) |
| Enrolled device telemetry | PostgreSQL (`live_telemetry_packets`) | Purged beyond 90 days (configurable via `older_than_days` retention purge) |
| Resolved incident PII (`reporter_name`, `reporter_username`, `description`) | PostgreSQL (`incidents`) | Redacted via `retention-purge` past configured threshold (default 365 days; minimum 30 days) |
| Local browser drafts & offline map packs | Browser `IndexedDB` (`ner-field-reports`, `routeshield_offline_maps_v1`) | Scoped by signed-in operator account; user can clear sent reports or delete map packs locally at any time |

## 5. Rights of Data Principals

Operators and contributors may request access, correction, session revocation, account suspension, or deletion via the deployment administrator (`POST /api/v1/users/{username}/status`, `POST /api/v1/admin/retention-purge`) or the configured grievance contact listed in `SECURITY.md`.
