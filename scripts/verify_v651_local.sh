#!/usr/bin/env bash
# Scoped checks only. Does not certify complete offline or live functionality.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/verify_v65_local.sh
node scripts/test_v651_provisioning.mjs
node scripts/test_v651_resources.mjs
node --check scripts/verify_v651_acceptance.mjs
node --check scripts/v651_release_gates.mjs
printf '\nScoped V6.5.1 verification complete; full runtime gates remain separate.\n'
