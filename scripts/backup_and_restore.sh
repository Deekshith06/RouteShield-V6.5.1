#!/usr/bin/env bash
set -euo pipefail

# Verified backup, isolated restore, schema/PostGIS validation, and corruption detection (PUBLIC-011).
DB_CONTAINER="${NER_DB_CONTAINER:-routeshield-test-pg}"
DB_USER="${NER_DB_USER:-ner_admin}"
SOURCE_DB="${NER_DB_NAME:-ner_fresh}"
BACKUP_DIR="${NER_BACKUP_DIR:-$(cd "$(dirname "$0")/.." && pwd)/artifacts/backups}"
VERIFY_RESTORE="${NER_VERIFY_RESTORE:-1}"
RETENTION_KEEP="${NER_BACKUP_KEEP:-5}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${BACKUP_DIR}/routeshield_${SOURCE_DB}_${STAMP}.dump"

mkdir -p "${BACKUP_DIR}"
echo "[backup] Creating custom-format PostgreSQL dump from container=${DB_CONTAINER} db=${SOURCE_DB}..."
docker exec -i "${DB_CONTAINER}" pg_dump -U "${DB_USER}" -d "${SOURCE_DB}" --format=custom --compress=6 > "${OUT}"

if [ ! -s "${OUT}" ]; then
  echo "[backup] ERROR: Backup file is empty: ${OUT}" >&2
  exit 1
fi

SHA_OUT="${OUT}.sha256"
shasum -a 256 "${OUT}" > "${SHA_OUT}"
shasum -a 256 -c "${SHA_OUT}" >/dev/null
chmod 0600 "${OUT}" "${SHA_OUT}"
echo "[backup] Created verified dump $(basename "${OUT}") ($(wc -c < "${OUT}" | tr -d ' ') bytes)"

if [ "${VERIFY_RESTORE}" = "1" ]; then
  VERIFY_DB="ner_restore_verify_${STAMP}"
  echo "[restore-verify] Testing clean restore into isolated database ${VERIFY_DB}..."
  cleanup() {
    docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${VERIFY_DB}\";" >/dev/null 2>&1 || true
  }
  trap cleanup EXIT

  docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"${VERIFY_DB}\";" \
    -c "CREATE DATABASE \"${VERIFY_DB}\";" >/dev/null

  docker exec -i "${DB_CONTAINER}" pg_restore \
    --no-owner --exit-on-error -U "${DB_USER}" -d "${VERIFY_DB}" < "${OUT}"

  echo "[restore-verify] Verifying PostGIS, pgRouting, row counts, geometry validity, and schema migrations..."
  SRC_EDGES="$(docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${SOURCE_DB}" -XAtq -c "SELECT count(*) FROM road_segments;")"
  RST_EDGES="$(docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${VERIFY_DB}" -XAtq -c "SELECT count(*) FROM road_segments;")"
  SRC_TR="$(docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${SOURCE_DB}" -XAtq -c "SELECT count(*) FROM turn_restrictions;")"
  RST_TR="$(docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${VERIFY_DB}" -XAtq -c "SELECT count(*) FROM turn_restrictions;")"
  INV_GEOM="$(docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${VERIFY_DB}" -XAtq -c "SELECT count(*) FROM road_segments WHERE ST_IsEmpty(geom) OR NOT ST_IsValid(geom);")"
  EXT_OK="$(docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${VERIFY_DB}" -XAtq -c "SELECT (SELECT EXISTS(SELECT FROM pg_extension WHERE extname='postgis')) AND (SELECT EXISTS(SELECT FROM pg_extension WHERE extname='pgrouting'));")"
  MAX_MIG="$(docker exec -i "${DB_CONTAINER}" psql -U "${DB_USER}" -d "${VERIFY_DB}" -XAtq -c "SELECT max(version) FROM ner_schema_migrations;")"

  if [ "${SRC_EDGES}" != "${RST_EDGES}" ] || [ "${SRC_TR}" != "${RST_TR}" ]; then
    echo "[restore-verify] ERROR: Row count mismatch edges(${SRC_EDGES}!=${RST_EDGES}) restrictions(${SRC_TR}!=${RST_TR})" >&2
    exit 1
  fi
  if [ "${INV_GEOM}" != "0" ] || [ "${EXT_OK}" != "t" ]; then
    echo "[restore-verify] ERROR: Geometry/extension check failed (invalid_geom=${INV_GEOM}, ext=${EXT_OK})" >&2
    exit 1
  fi
  echo "[restore-verify] PASS: restored ${RST_EDGES} edges, ${RST_TR} restrictions, migration v${MAX_MIG}, ext=${EXT_OK}, invalid_geom=${INV_GEOM}"

  # Verify corrupt dump is strictly rejected non-zero
  CORRUPT_FILE="$(mktemp "${TMPDIR:-/tmp}/routeshield_corrupt.XXXXXX")"
  printf "corrupted-dump-header-000" > "${CORRUPT_FILE}"
  if docker exec -i "${DB_CONTAINER}" pg_restore -U "${DB_USER}" -d "${VERIFY_DB}" < "${CORRUPT_FILE}" >/dev/null 2>&1; then
    rm -f "${CORRUPT_FILE}"
    echo "[restore-verify] ERROR: Corrupt dump unexpectedly succeeded!" >&2
    exit 1
  fi
  rm -f "${CORRUPT_FILE}"
  echo "[restore-verify] PASS: Corrupt dump strictly rejected by pg_restore"
fi

# Retention pruning keeping newest N dumps
if [ "${RETENTION_KEEP}" -gt 0 ]; then
  ls -1t "${BACKUP_DIR}"/routeshield_*.dump 2>/dev/null | tail -n +"$((RETENTION_KEEP + 1))" | while IFS= read -r old_dump; do
    rm -f "${old_dump}" "${old_dump}.sha256"
    echo "[retention] Pruned expired backup $(basename "${old_dump}")"
  done
fi
