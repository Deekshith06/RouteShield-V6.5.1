# RouteShield NER — Public HTTPS Deployment Guide

**Target Topology:** Self-Hosted Docker Compose + Caddy Automatic TLS ([`compose.prod.yaml`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/compose.prod.yaml), [`deploy/caddy/Caddyfile.prod`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/deploy/caddy/Caddyfile.prod)).

---

## 1. Network Exposure & Port Isolation

- **Public Internet Ports:** Expose **ONLY `80/tcp` (ACME/redirect) and `443/tcp` (HTTPS)** on Caddy (`web` service).
- **Private Internal Network Only:** PostgreSQL (`5432`) and FastAPI (`8000`) publish **zero host ports** in `compose.prod.yaml` (`ports: []`). All internal traffic uses Docker bridge DNS (`db:5432`, `api:8000`).

---

## 2. Mandatory Secret & Environment Checklist

| Variable | Requirement |
|---|---|
| `NER_ENV` | Must be `production` (fails closed without secrets, raises scrypt cost to `N=131072`) |
| `NER_ALLOW_DEV_DEFAULTS` | Must be `0` (disables all hardcoded dev credentials) |
| `NER_SESSION_SECRET` | `>= 32` random bytes (`openssl rand -hex 32`) |
| `NER_ADMIN_PASSWORD` / `NER_AUTH_USERS_JSON` | Explicit high-entropy passwords (`>= 12` chars) or pre-hashed `scrypt` entries |
| `NER_SITE_ADDRESS` | Public DNS hostname for ACME TLS certificate provisioning |
| `NER_TRUSTED_PROXIES` | CIDR list of reverse proxy / upstream LB (only these peers' `X-Forwarded-For` headers are trusted) |
| `POSTGRES_PASSWORD`, `NER_WEB_DB_PASSWORD`, `NER_INGEST_DB_PASSWORD`, `NER_WEATHER_DB_PASSWORD` | Four distinct random database passwords |

---

## 3. Production Startup, Migration & Health Verification

```sh
docker compose -f compose.yaml -f compose.prod.yaml up -d db
python scripts/migrate.py --database-url "postgresql://ner_admin:${POSTGRES_PASSWORD}@<db-host>:5432/ner" --check
docker compose -f compose.yaml -f compose.prod.yaml --profile weather up -d
curl -fsS "https://${NER_SITE_ADDRESS}/healthz"
```

Verify HTTP headers cleanly (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy`).
