#!/usr/bin/env bash
# Scoped repeatable checks, NOT a public-release qualification.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/audit_v621_source.mjs
python3 - <<'PY'
import ast,pathlib
files=[p for d in ['backend','scripts','ml-assistant'] for p in pathlib.Path(d).rglob('*.py') if not any(x in p.parts for x in ['.venv','__pycache__'])]
for p in files:ast.parse(p.read_text(),filename=str(p))
print('Python syntax:',len(files),'files')
PY
node scripts/test_v63_regressions.mjs
node scripts/test_v621_core.mjs
python3 scripts/test_v621_weather.py
node scripts/test_v62_source.mjs
node scripts/test_v62_proxy.mjs
node --check scripts/verify_v63_acceptance.mjs
python3 scripts/check_v62_resources.py --bundled-only
printf '\nScoped local checks passed. Full resource preflight, full build, full backend/browser tests, native device and release gates remain separate.\n'
