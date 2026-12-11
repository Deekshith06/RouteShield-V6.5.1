# RouteShield NER — Public Deployment Checklist & Operations Runbook

**Target Stack:** Docker Compose + PostGIS/pgRouting (`postgres:16-trixie`) + FastAPI (`python:3.12-slim-trixie`) + Caddy Automatic TLS (`caddy:2.11-alpine`)  
**Files Used:** [`compose.yaml`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/compose.yaml), [`compose.prod.yaml`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/compose.prod.yaml), [`deploy/caddy/Caddyfile.prod`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/deploy/caddy/Caddyfile.prod), [`.env.example`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/.env.example)

---

## 1. Host Requirements & Resource Allocation

- **Minimum Compute (`compose.yaml` service limits sum `5.0 CPUs` / `4.5 GB` peak):**
  - `db`: `2.0 CPU`, `2 GB RAM`
  - `api`: `2.0 CPU`, `2 GB RAM`
  - `web` (Caddy): `1.0 CPU`, `512 MB RAM`
- **Recommended Host Sizing:** **4+ vCPU, 8 GB RAM, 20 GB SSD** (leaves headroom for OS, WAL logs, `pg_dump` backups, and optional `weather` profile worker).
- **Ingress Firewall Rules:** Open **only TCP `80`** (ACME HTTP-01 / HTTPS redirect) and **TCP `443`** (HTTPS). **Never expose `5432` or `8000`** (`compose.prod.yaml` pins `ports: []` on `db` and `api`).

---

## 2. Secret Generation & Configuration (`.env`)

Create `.env` (`chmod 600 .env`, never commit) populated with distinct high-entropy values:

```sh
cat > .env <<EOF
NER_ENV=production
NER_ALLOW_DEV_DEFAULTS=0
NER_SITE_ADDRESS=routeshield.example.org
NER_PUBLIC_ORIGIN=https://routeshield.example.org
NER_TRUSTED_PROXIES=127.0.0.1/32,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16

POSTGRES_PASSWORD=$(openssl rand -hex 24)
NER_WEB_DB_PASSWORD=$(openssl rand -hex 24)
NER_INGEST_DB_PASSWORD=$(openssl rand -hex 24)
NER_WEATHER_DB_PASSWORD=$(openssl rand -hex 24)

NER_SESSION_SECRET=$(openssl rand -hex 32)
NER_REVIEW_TOKEN=$(openssl rand -hex 24)
NER_ADMIN_PASSWORD=$(openssl rand -base64 18)
NER_REVIEWER_PASSWORD=$(openssl rand -base64 18)

NER_GATEWAY_USER=gateway_admin
NER_GATEWAY_PASSWORD_HASH='$(docker run --rm caddy:2.11-alpine caddy hash-password --plaintext "$(openssl rand -base64 18)")'
EOF
chmod 600 .env
```

> [!IMPORTANT]
> Single-quote `NER_GATEWAY_PASSWORD_HASH` in `.env` so Docker Compose preserves `$2a$...` bcrypt characters without variable interpolation. **Zero-Trust Requirement:** Obtain written system-owner acceptance for residual upstream Debian `CVE-2026-6653` ([`docs/RESIDUAL_SECURITY_RISK_REGISTER.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/RESIDUAL_SECURITY_RISK_REGISTER.md)) before opening `443/tcp` to untrusted internet users.

---

## 3. Initial Database Provisioning, Migrations & Geodata Setup

1. **Start database & initialize schema + least-privilege roles (`ner_web`, `ner_ingest`, `ner_weather`):**
   ```sh
   docker compose -f compose.yaml -f compose.prod.yaml up -d --build db
   docker compose -f compose.yaml -f compose.prod.yaml exec -T db pg_isready -U ner_admin -d ner
   ```
2. **Apply/verify advisory-locked SQL migrations ([`scripts/migrate.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/migrate.py)):**
   ```sh
   python3 scripts/migrate.py --database-url "postgresql://ner_admin:${POSTGRES_PASSWORD}@127.0.0.1:5432/ner" --apply
   # Or via temporary admin exec inside docker network if 5432 is unmapped
   ```
3. **Hydrate geodata volume (`/data` mounts `data/hazard_bundle.skops`, `data/hazard_manifest.json`, `data/hazard.ubj`) & ingest canonical `71,129`-edge network:**
   - Copy verified `data/hazard_bundle.skops`, `data/hazard_manifest.json`, `data/hazard.ubj`, and raw inputs (`data/raw/`) into the `geodata` Docker volume (or mount pre-verified volume), then run the one-shot `pipeline` profile once:
   ```sh
   docker compose -f compose.yaml -f compose.prod.yaml --profile pipeline run --rm ingest \
     python -m ner.ingest_ner_geodata --geography-only
   ```
4. **Launch API, Caddy HTTPS gateway, and periodic weather/hazard updater (`--profile weather` runs every `1800s`):**
   ```sh
   docker compose -f compose.yaml -f compose.prod.yaml --profile weather up -d --build
   ```

---

## 4. Health Monitoring, Automated Schedules & Secret Rotation

- **Health & Status Probes:**
  - `GET https://${NER_SITE_ADDRESS}/healthz` -> `{"status":"ok","db":true,"model_loaded":true}`
  - `GET https://${NER_SITE_ADDRESS}/api/v1/status` -> verifies `edges: 71129`, `scored_edges: 71129`, `weather_fresh: true`, `model_loaded: true`
  - `GET https://${NER_SITE_ADDRESS}/api/v1/system/metrics` (authenticated operator/analyst) -> monitor `5xx`, `rate_limit_denials`, cache hit ratio, WS clients
- **Nightly Backup & Verified Restore Cron (`02:15 UTC` daily):**
  ```cron
  15 2 * * * cd /opt/routeshield && NER_DB_CONTAINER=routeshield-db-1 NER_DB_NAME=ner NER_VERIFY_RESTORE=1 ./scripts/backup_and_restore.sh >> /var/log/routeshield-backup.log 2>&1
  ```
- **Session Signing Key Rotation (Zero Downtime):**
  1. Set `NER_SESSION_SECRETS="<new_64_hex>,<old_64_hex>"` in `.env` and recreate `api` (`docker compose -f compose.yaml -f compose.prod.yaml up -d --no-deps api`).
  2. Wait 24h (token TTL), remove `<old_64_hex>`, and recreate `api`.
  3. Immediate forced revocation: `POST /api/v1/users/{username}/status` with `{"active": false, "revoke_sessions": true}`.

---

## 5. Rollback Procedure

1. **Application Container Rollback:** Retag previous immutable image SHA (`docker tag ...`) or `git checkout <prior-freeze-tag>` and run `docker compose -f compose.yaml -f compose.prod.yaml up -d --no-deps api web`.
2. **Database Restore Rollback (Verified Custom-Format Dump):**
   ```sh
   shasum -a 256 -c artifacts/backups/<dump>.dump.sha256
   docker compose -f compose.yaml -f compose.prod.yaml stop api weather
   docker compose -f compose.yaml -f compose.prod.yaml exec -T db pg_restore --clean --if-exists --exit-on-error -U ner_admin -d ner < artifacts/backups/<dump>.dump
   python3 scripts/migrate.py --database-url "<admin_dsn>" --check
   docker compose -f compose.yaml -f compose.prod.yaml start api weather
   ```
