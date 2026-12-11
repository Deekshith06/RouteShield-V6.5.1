#!/bin/sh
set -eu

if [ -n "${DATABASE_URL:-}" ] || [ -n "${NER_DB_HOST:-}" ]; then
  DB_URL="${DATABASE_URL:-postgresql://${NER_DB_USER:-ner_admin}:${NER_DB_PASSWORD:-}@${NER_DB_HOST}:${NER_DB_PORT:-5432}/${NER_DB_NAME:-ner}}"
  python /app/scripts/migrate.py --database-url "$DB_URL" --init-schema
fi

exec uvicorn ner.main:app --host 0.0.0.0 --port "${PORT:-8000}" --workers 1
