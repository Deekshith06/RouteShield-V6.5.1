# RouteShield NER — Observability, SLOs & Incident Runbooks

## 1. Endpoints & Telemetry Signals

| Signal | Endpoint / Sink | Contents |
|---|---|---|
| Liveness & DB readiness | `GET /healthz` | PostgreSQL connectivity boolean + loaded hazard model flag |
| Graph & model status | `GET /api/v1/status` | `revision`, `geography_generation`, closed/elevated/scored edge counts, `weather_fresh`, `scenario_available` |
| Operational metrics | `GET /api/v1/system/metrics` | Request totals, 5xx count, rate-limit denials, route cache hits/misses, tile/pack cache sizes, active WS subscribers |
| Structured HTTP logs | `routeshield.api` stdout JSON | `request_id` (`X-Request-ID`), method, path, status, `duration_ms`, resolved `client_ip` (never tokens, passwords, or cookies) |
| Immutable security audit | `GET /api/v1/audit-logs` | Actor role/ID, login failures/successes, device enrollments, incident submissions/reconciliations, user status changes |

## 2. Target Public-Demo Service Level Objectives (SLOs)

- **Health & Read Availability:** `>= 99.5%` HTTP 2xx on `/healthz`, `/api/v1/status`, `/api/v1/route`, `/api/v1/tiles/*`.
- **Warm / Cached Routing Latency:** `p95 < 150 ms`; concurrent duplicate route burst (`c=50`) >= `99%` success without `503` storms.
- **Database Durability (`RPO / RTO`):** Custom-format `pg_dump` backups verified by [`scripts/backup_and_restore.sh`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/backup_and_restore.sh) restoring cleanly into an isolated database (`RTO < 5 min` measured for 47 MB dump).

## 3. Incident Response Runbooks

1. **Credential / Token Compromise:**
   - Immediately revoke user sessions and/or suspend account: `POST /api/v1/users/{username}/status` with `{"active": false, "revoke_sessions": true}`.
   - For global signing-key rotation without mass outage, set `NER_SESSION_SECRETS="<new_secret>,<old_secret>"`, deploy, then drop `<old_secret>` once session TTL expires.
2. **Suspected ML Model Tampering (`Load Failure`):**
   - `ml_hazard_model.load_model_with_digest()` fails startup if `hazard_bundle.skops` / `.joblib` SHA-256 mismatches [`data/hazard_manifest.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/hazard_manifest.json). Restore verified artifact from signed release bundle; never bypass manifest verification.
3. **Database Corruption / Recovery:**
   - Run `NER_VERIFY_RESTORE=1 scripts/backup_and_restore.sh` to validate candidate dump before cutover, then restore with `pg_restore --exit-on-error` and re-run `scripts/migrate.py --check`.
4. **Telemetry Device Compromise / Replay Attack:**
   - Suspend compromised device (`POST /api/v1/devices` with `{"device_id": "...", "owner_username": "...", "status": "revoked"}`); backend immediately rejects subsequent `POST /api/v1/telemetry` frames with HTTP `403`.
