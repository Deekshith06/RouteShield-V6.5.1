# Final Deployment, TLS Staging, Persistence & Clean-Room Verification

## 1. Self-Hosted Caddy Automatic TLS HTTPS Staging (`scripts/verify_https_tls_staging.sh`)

Executed [`verify_https_tls_staging.sh`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/verify_https_tls_staging.sh) against [`compose.yaml`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/compose.yaml), [`compose.prod.yaml`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/compose.prod.yaml), and [`deploy/caddy/Caddyfile.prod`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/deploy/caddy/Caddyfile.prod) using ephemeral randomized credentials and isolated Docker volumes:

| Verification Check | Observed Result |
|---|---|
| Caddyfile global & site blocks | Removed stray site-address directive inside global `{ ... }` block in `deploy/caddy/Caddyfile.prod`; Caddy obtained local TLS cert cleanly with zero parse errors. |
| TLS response & security headers (`https://localhost:18443/api/v1/status`) | **`HTTP/2 200`**, `strict-transport-security: max-age=31536000; includeSubDomains`, `content-security-policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `permissions-policy: geolocation=(self), camera=(), microphone=()`, `referrer-policy: strict-origin-when-cross-origin`, `x-ratelimit-remaining: 299`. |
| HTTP-to-HTTPS redirect (`http://127.0.0.1:18089/`) | **`308`** permanent redirect to HTTPS. |
| Production fail-closed auth (`NER_ENV=production`, `NER_ALLOW_DEV_DEFAULTS=0`) | Default `ner-admin-local-only` password returned **`401`**; randomized `$ADMIN_SECRET` login + `GET /api/v1/auth/me` returned **`{"username":"admin","role":"Administrator"}`**. |
| SPA & MapLibre ES Module worker over TLS | `GET /` returned **`200`**; `GET /assets/maplibre-gl-worker-BZdkatZW.mjs` returned `content-type: text/javascript; charset=utf-8`. |
| Non-root container & DB least-privilege isolation | Runtime API container `id -u` = **`10001`** (`ner`); `psql -U ner_web` executing `DELETE FROM public.road_segments;` was cleanly rejected. |
| API container restart session survival | After `docker compose ... restart api`, existing `X-Session-Token` passed `/api/v1/auth/me` over TLS without re-login. |

## 2. Clean-Room Docker Compose Verification (`artifacts/final-deployment/verify_docker_cleanroom.sh`)

Executed full clean-room stack on ephemeral port `18088` with randomized Caddy Basic Auth + DB credentials (`routeshield-cleanroom-audit`):
- Fresh PostgreSQL 16 + PostGIS container initialized cleanly (`schema.sql` including migration `005` + `20-roles.sh`) and reached `healthy` in `5.8s`.
- Verified fail-closed fallback login `401`, Caddy Basic Auth + `X-Session-Token` passthrough to `/api/v1/auth/me` and `/api/v1/system/sbom` (CycloneDX 1.5), and `200` on `/`, `/sw.js`, and `/offline-map`.

## 3. PostgreSQL Backup, Restore & Corruption Rejection (`scripts/backup_and_restore.sh`)

- Verified [`backup_and_restore.sh`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/backup_and_restore.sh) on reconciled `ner_fresh`:
  - Dump file: `routeshield_ner_fresh_20261127T065918Z.dump` (`49,306,215` bytes + SHA-256 verification).
  - Isolated restore DB passed with exact counts: **`71,129` edges, `12` turn restrictions (`9` node, `3` way), migration `v5`, PostGIS `ext=t`, `invalid_geom=0`**.
  - Corrupt dump archive probe rejected with non-zero exit status as designed.

## 4. Multi-Worker (--workers 2) Concurrency & Auth Persistence (`test_distributed_rate_limit_and_auth.py`)

- Real multi-process Uvicorn (`--workers 2`) integration test passed in [`test_distributed_rate_limit_and_auth.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/tests/test_distributed_rate_limit_and_auth.py): verified shared PostgreSQL `rate_limit_buckets` quota enforcement (`X-RateLimit-Remaining` & `429`), cross-worker logout session invalidation, logout race safety, mid-session DB role elevation check, expired token rejection, signing-key rotation (`NER_SESSION_PREVIOUS_SECRET`), DB outage fail-closed behavior (`BrokenPool`), bounded RSS under concurrent `scrypt(N=131072)`, and self-hosted `/api/v1/boundaries/districts`.
