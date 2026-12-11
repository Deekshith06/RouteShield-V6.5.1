# Deploying RouteShield NER V6.5.1 Separately (Railway / Docker Compose)

V6.5.1 requires PostgreSQL 16 with **PostGIS** and **pgRouting** (`CREATE EXTENSION postgis; CREATE EXTENSION pgrouting;`) and ~2 GB RAM each for `db` and `api`.

## Option 1: Railway (3-Service Project from `Deekshith06/RouteShield-V6.5.1`)

1. **Database (`db` service):**
   - New Service → GitHub Repo `Deekshith06/RouteShield-V6.5.1`
   - Set **Dockerfile Path** to `backend/postgres.Dockerfile` (and **Root Directory** `/` or `backend`).
   - Attach a **Volume** mounted at `/var/lib/postgresql/data`.
   - Set env vars:
     - `POSTGRES_DB=ner`
     - `POSTGRES_USER=ner_admin`
     - `POSTGRES_PASSWORD=<strong-password>`

2. **Backend (`api` service):**
   - New Service → GitHub Repo `Deekshith06/RouteShield-V6.5.1`
   - Set **Dockerfile Path** to `deploy/railway/Dockerfile.api`.
   - Set env vars:
     - `DATABASE_URL=postgresql://ner_admin:${{db.POSTGRES_PASSWORD}}@${{db.RAILWAY_PRIVATE_DOMAIN}}:5432/ner`
     - `NER_ENV=production`
     - `NER_SESSION_SECRET=<64-char-hex>`
     - `NER_REVIEW_TOKEN=<48-char-hex>`
     - `NER_ADMIN_PASSWORD=<strong-password>`
     - `NER_REVIEWER_PASSWORD=<strong-password>`
     - `NER_PUBLIC_ORIGIN=https://<your-web-domain>.up.railway.app`
     - `NER_FLEET_ENABLED=false` (optional)
   - Healthcheck path: `/healthz`
   - On startup, `/app/entrypoint.sh` runs `scripts/migrate.py --init-schema` and starts `uvicorn`.

3. **Frontend (`web` service):**
   - New Service → GitHub Repo `Deekshith06/RouteShield-V6.5.1`
   - Set **Dockerfile Path** to `deploy/railway/Dockerfile.web`.
   - Set env var:
     - `API_UPSTREAM=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:${{api.PORT}}` (or `http://api.railway.internal:8000`)
   - Generate a Public Domain on this service.

## Option 2: Linux VPS with Docker Compose (4+ GB RAM)

```sh
cp .env.example .env
# Fill secrets and NER_SITE_ADDRESS in .env
docker compose -f compose.yaml -f compose.prod.yaml --profile weather up -d --build
```
