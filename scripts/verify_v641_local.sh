#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/verify_v64_local.sh
node scripts/test_v641_regressions.mjs
for f in scripts/{v641_browser_scenarios,v641_release_gates,verify_v641_acceptance}.mjs; do node --check "$f"; done
printf '\nScoped V6.4.1 checks passed. No browser, model inference or full release qualification implied.\n'
