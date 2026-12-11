#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for run in 1 2 3 4 5; do
 echo "=== VERIFICATION RUN $run ==="
 node scripts/audit_v621_source.mjs
 python - <<'PY'
import ast,pathlib
files=list(pathlib.Path('backend').rglob('*.py'))+list(pathlib.Path('scripts').glob('*.py'))+list(pathlib.Path('ml-assistant').rglob('*.py'))
for p in files: ast.parse(p.read_text(encoding='utf-8'),filename=str(p))
print('Python syntax:',len(files),'files;',sum(len(p.read_text().splitlines()) for p in files),'lines')
PY
 node scripts/test_v621_core.mjs
 python scripts/test_v621_weather.py
 node scripts/test_v62_source.mjs
 node scripts/test_v62_proxy.mjs
 python scripts/check_v62_resources.py --bundled-only > /tmp/rs621-resources-$$.log
 head -2 /tmp/rs621-resources-$$.log
 rm -f /tmp/rs621-resources-$$.log
 echo "RUN $run: AVAILABLE CHECKS PASS"
done
