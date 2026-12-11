#!/usr/bin/env python3
"""Verify shipped artifacts and list missing resources; full release check fails closed."""
import argparse
import hashlib
import json
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'

def digest(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--bundled-only', action='store_true', help='Check bundled data only, not release qualification')
    args = parser.parse_args()
    problems = []
    missing = []
    pm = json.loads((DATA / 'v5/ner_places_manifest.json').read_text())
    for file, key in [('ner_places_v5.sqlite', 'sqlite_sha256'), ('ner_essential_services.json', 'json_sha256')]:
        p = DATA / 'v5' / file
        if not p.is_file() or digest(p) != pm[key]: problems.append(file + ': missing or checksum mismatch')
    with sqlite3.connect((DATA / 'v5/ner_places_v5.sqlite').as_uri() + '?mode=ro', uri=True) as db:
        integrity = db.execute('PRAGMA integrity_check').fetchone()[0]
        count = db.execute('SELECT COUNT(*) FROM places').fetchone()[0]
        print('SQLite integrity:', integrity, 'records:', count)
        if integrity != 'ok' or count != pm['total_places']: problems.append('SQLite content')
    records = json.loads((DATA / 'v5/ner_essential_services.json').read_text())['places']
    if len(records) != count: problems.append('JSON record count')
    hm = json.loads((DATA / 'hazard_manifest.json').read_text())
    for f, meta in hm['artifacts'].items():
        p = DATA / f
        if not p.is_file() or digest(p) != meta['sha256']: problems.append(f + ': missing or checksum mismatch')
    for name in ('ner_emergency_contacts.json',):
        if not (DATA / 'v5' / name).is_file(): problems.append(name)
    mm = json.loads((DATA / 'v5/assistant_v51_onnx_manifest.json').read_text())
    for name in ('browser_onnx_q4_manifest', 'onnx_int4_genai_manifest'):
        for rel, meta in mm[name]['files'].items():
            p = (ROOT / rel).resolve()
            if not p.is_relative_to(DATA.resolve()): problems.append('Unsafe manifest path: ' + rel); continue
            if not p.is_file(): missing.append(rel)
            elif p.stat().st_size != meta['size_bytes'] or digest(p) != meta['sha256']: problems.append('Corrupt: ' + rel)
    for name in ('ner_junctions_v6.json', 'ner_imagery_manifest.json'):
        if not (DATA / 'v5' / name).is_file(): missing.append('data/v5/' + name)
    print('Bundled data failures:', problems)
    print('Missing external artifacts:', json.dumps(missing, indent=2))
    print('Road graph/PostGIS generation and runtime/browser gates require independent verification; this script does not qualify them.')
    return 1 if problems or (missing and not args.bundled_only) else 0

if __name__ == '__main__':
    raise SystemExit(main())
