#!/usr/bin/env python3
"""Read-only environment diagnosis. Exits nonzero if required tools/resources are unavailable."""
import importlib.metadata as metadata
import json, shutil, subprocess, sys
from pathlib import Path
from packaging.requirements import Requirement
root=Path(__file__).resolve().parents[1]
result={'python':sys.version,'required_tools':{},'python_packages':{},'node_packages':{},'resources':None}
for name in ('node','npm','docker','psql'):
    result['required_tools'][name]=shutil.which(name)
for line in (root/'backend/requirements.txt').read_text().splitlines()+(root/'backend/requirements-test.txt').read_text().splitlines():
    if not line.strip() or line.startswith(('#','-')):continue
    req=Requirement(line)
    try:
        version=metadata.version(req.name);result['python_packages'][req.name]={'version':version,'satisfies':req.specifier.contains(version,prereleases=True)}
    except metadata.PackageNotFoundError:result['python_packages'][req.name]={'version':None,'satisfies':False}
package=json.loads((root/'frontend/package.json').read_text())
for name in sorted(set(package['dependencies'])|set(package['devDependencies'])):
    p=root/'frontend/node_modules'/name/'package.json'
    try:result['node_packages'][name]=json.loads(p.read_text())['version']
    except (OSError,ValueError,KeyError):result['node_packages'][name]=None
p=subprocess.run([sys.executable,str(root/'scripts/check_v62_resources.py')],capture_output=True,text=True)
result['resources']={'exit_code':p.returncode,'output':p.stdout,'error':p.stderr}
# Docker/psql are diagnostics, not mandatory when a separately configured DB is used.
blocked=any(not result['required_tools'][n] for n in ('node','npm')) or any(not v['satisfies'] for v in result['python_packages'].values()) or any(v is None for v in result['node_packages'].values()) or p.returncode!=0
result['status']='BLOCKED' if blocked else 'PREREQUISITES_PRESENT_NOT_RUNTIME_VERIFIED'
print(json.dumps(result,indent=2));sys.exit(int(blocked))
