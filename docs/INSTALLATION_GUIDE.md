# RouteShield NER — Installation & Operations Guide

## 1. Prerequisites

- Docker & Docker Compose (for PostgreSQL 16 + PostGIS 3.4+ + pgRouting)
- Python 3.12+ (`uv` or `venv`)
- Node.js 22+ & npm

## 2. Database Setup (Isolated Docker PostGIS + pgRouting)

```bash
docker build -f backend/postgres.Dockerfile -t routeshield-pg16 backend/
docker run -d --name routeshield-pg --restart unless-stopped \
  -e POSTGRES_USER=ner_admin -e POSTGRES_PASSWORD=<admin_pw> -e POSTGRES_DB=ner \
  -p 5432:5432 routeshield-pg16
psql "postgresql://ner_admin:<admin_pw>@127.0.0.1:5432/ner" -f backend/schema.sql
psql "postgresql://ner_admin:<admin_pw>@127.0.0.1:5432/ner" \
  -v NER_WEB_DB_PASSWORD='<web_pw>' -v NER_INGEST_DB_PASSWORD='<ingest_pw>' \
  -v NER_WEATHER_DB_PASSWORD='<weather_pw>' -v POSTGRES_DB=ner -f backend/database/roles.sql
```

## 3. Backend Environment & Geodata Ingestion

```bash
python3.12 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt

# Ingest all 8 NER states + North Bengal NH-10/NH-27 connector + Copernicus 30m DEM
DATABASE_URL="postgresql://ner_ingest:<ingest_pw>@127.0.0.1:5432/ner" \
  PYTHONPATH=backend backend/.venv/bin/python -m ner.ingest_ner_geodata --region ner-all --dem-provider copernicus

# Score edges with live Open-Meteo Forecast + GloFAS Flood + calibrated COOLR+ERA5 hazard bundle
DATABASE_URL="postgresql://ner_weather:<weather_pw>@127.0.0.1:5432/ner" \
  PYTHONPATH=backend backend/.venv/bin/python -m ner.ml_hazard_model refresh
```

## 4. Running API & Production Frontend

```bash
# Backend API
DATABASE_URL="postgresql://ner_web:<web_pw>@127.0.0.1:5432/ner" \
  NER_SESSION_SECRET="<strong-random-32b-secret>" \
  PYTHONPATH=backend backend/.venv/bin/uvicorn ner.main:app --host 0.0.0.0 --port 8000

# Frontend build
cd frontend && npm ci && npm run build
```

Or launch all services cleanly with `docker compose up -d --build`.

## 5. Backup & Verification

Run `./scripts/backup_and_restore.sh` with `DATABASE_URL` set to produce custom-format `pg_dump` archives and SHA-256 checksums.
