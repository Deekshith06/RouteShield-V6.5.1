#!/usr/bin/env bash
# Scope: isolated regression, source parsing, bundled data only. Does NOT qualify release.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/verify_v63_local.sh
node scripts/test_v64_regressions.mjs
python3 scripts/test_v64_weather.py
node scripts/test_v64_route_callbacks.mjs
node --check scripts/verify_v64_acceptance.mjs
node --check scripts/v64_browser_checks.mjs
node --check scripts/v64_release_gates.mjs
printf '\nV6.4 scoped verification passed; complete review, dependencies, model/map resources, browser/Android and security gates are separate.\n'
