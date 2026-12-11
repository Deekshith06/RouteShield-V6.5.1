#!/usr/bin/env bash
# Targeted evidence only. Does not certify the application or public release.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/verify_v641_local.sh
node scripts/test_v65_runtime.mjs
python3 scripts/test_v65_hazard_config.py
node --check scripts/verify_v65_acceptance.mjs
node --check scripts/v65_release_gates.mjs
printf '\nScoped V6.5 checks passed; real browser and full release gates are separate.\n'
