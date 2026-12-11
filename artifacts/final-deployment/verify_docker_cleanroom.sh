#!/usr/bin/env bash
# Isolated Clean-Room Docker Compose Deployment Verification
# Uses a dedicated project name (`routeshield-cleanroom-audit`), ephemeral port 18088, and fresh volumes
# with random per-run ephemeral credentials so no credential literals exist in source.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

PROJECT="routeshield-cleanroom-audit"
TMP_ENV="$(mktemp /tmp/routeshield-cleanroom.env.XXXXXX)"
TMP_OVERRIDE="$(mktemp /tmp/routeshield-cleanroom.override.XXXXXX).yaml"

cleanup() {
  docker compose -p "$PROJECT" -f compose.yaml -f "$TMP_OVERRIDE" --env-file "$TMP_ENV" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$TMP_ENV" "$TMP_OVERRIDE"
}
trap cleanup EXIT

rand_secret() { openssl rand -hex 16; }

GW_USER="cleanops"
GW_SECRET="$(rand_secret)"
PG_SECRET="$(rand_secret)"
WEB_DB_SECRET="$(rand_secret)"
INGEST_DB_SECRET="$(rand_secret)"
WEATHER_DB_SECRET="$(rand_secret)"
REV_SECRET="$(rand_secret)"
SESS_SECRET="$(openssl rand -hex 32)"
ADMIN_SECRET="$(rand_secret)"
REVIEWER_SECRET="$(rand_secret)"

CADDY_HASH="$(docker run --rm caddy:2.10.2-alpine caddy hash-password --plaintext "$GW_SECRET" | tail -n 1)"

cat > "$TMP_ENV" <<EOF
POSTGRES_PASSWORD=$PG_SECRET
NER_WEB_DB_PASSWORD=$WEB_DB_SECRET
NER_INGEST_DB_PASSWORD=$INGEST_DB_SECRET
NER_WEATHER_DB_PASSWORD=$WEATHER_DB_SECRET
NER_REVIEW_TOKEN=$REV_SECRET
NER_SESSION_SECRET=$SESS_SECRET
NER_ENV=production
NER_ALLOW_DEV_DEFAULTS=0
NER_ADMIN_PASSWORD=$ADMIN_SECRET
NER_REVIEWER_PASSWORD=$REVIEWER_SECRET
NER_GATEWAY_USER=$GW_USER
NER_GATEWAY_PASSWORD_HASH='$CADDY_HASH'
NER_PUBLIC_ORIGIN=http://127.0.0.1:18088
EOF

cat > "$TMP_OVERRIDE" <<EOF
services:
  web:
    ports: !override
      - "127.0.0.1:18088:80"
EOF

echo "1. Building fresh Compose images (db, api, web)..."
docker compose -p "$PROJECT" -f compose.yaml -f "$TMP_OVERRIDE" --env-file "$TMP_ENV" build

echo "2. Booting clean-room stack (fresh PostgreSQL volume -> schema.sql + 20-roles.sh -> api -> web)..."
docker compose -p "$PROJECT" -f compose.yaml -f "$TMP_OVERRIDE" --env-file "$TMP_ENV" up -d db api web

echo "3. Waiting for clean-room gateway HTTP 200 on 127.0.0.1:18088/api/v1/status..."
for i in $(seq 1 45); do
  if curl -sf -u "$GW_USER:$GW_SECRET" http://127.0.0.1:18088/api/v1/status > artifacts/final-deployment/cleanroom-status.json 2>/dev/null; then
    break
  fi
  sleep 1
done

cat artifacts/final-deployment/cleanroom-status.json
echo ""

echo "4. Verifying fail-closed default credentials in NER_ENV=production (default password MUST fail 401)..."
FAIL_CODE=$(curl -s -o /dev/null -w "%{http_code}" -u "$GW_USER:$GW_SECRET" -X POST http://127.0.0.1:18088/api/v1/auth/login -H "Content-Type: application/json" -d '{"username":"admin","password":"ner-admin-local-only"}')
echo "Default fallback password login HTTP code: $FAIL_CODE"
test "$FAIL_CODE" = "401"

echo "5. Verifying explicit admin credentials + Caddy X-Session-Token passthrough to RBAC endpoint..."
LOGIN_JSON=$(curl -sf -u "$GW_USER:$GW_SECRET" -X POST http://127.0.0.1:18088/api/v1/auth/login -H "Content-Type: application/json" -d "{\"username\":\"admin\",\"password\":\"$ADMIN_SECRET\"}")
TOKEN=$(python3 -c 'import sys, json; print(json.loads(sys.argv[1])["access_token"])' "$LOGIN_JSON")
ME_JSON=$(curl -sf -u "$GW_USER:$GW_SECRET" http://127.0.0.1:18088/api/v1/auth/me -H "X-Session-Token: $TOKEN")
echo "Clean-room /auth/me through Caddy Basic Auth + X-Session-Token: $ME_JSON"

SBOM_HEAD=$(curl -sf -u "$GW_USER:$GW_SECRET" http://127.0.0.1:18088/api/v1/system/sbom -H "X-Session-Token: $TOKEN" | head -c 220)
echo "Clean-room /system/sbom sample: $SBOM_HEAD"

echo "6. Verifying HTML shell + Service Worker served cleanly through Caddy..."
HTML_CODE=$(curl -s -o /dev/null -w "%{http_code}" -u "$GW_USER:$GW_SECRET" http://127.0.0.1:18088/)
SW_CODE=$(curl -s -o /dev/null -w "%{http_code}" -u "$GW_USER:$GW_SECRET" http://127.0.0.1:18088/sw.js)
OFF_CODE=$(curl -s -o /dev/null -w "%{http_code}" -u "$GW_USER:$GW_SECRET" http://127.0.0.1:18088/offline-map)
echo "Gateway HTML=$HTML_CODE SW=$SW_CODE OfflineRoute=$OFF_CODE"
test "$HTML_CODE" = "200" && test "$SW_CODE" = "200" && test "$OFF_CODE" = "200"

echo "7. Clean-room verification PASSED! Tearing down isolated containers and volumes cleanly."
