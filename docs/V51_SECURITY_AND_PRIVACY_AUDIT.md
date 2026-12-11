# V51-017 — Security, Privacy & Dependency Audit Report

Scanned branch `feature/v5.1-complete-offline-intelligence` across backend Python, frontend TypeScript/React, Docker configuration, and Android Kotlin codebases (`ml-assistant/reports/v51_*.json`).

## Observed Scan Outcomes
1. **Frontend Dependencies (`npm audit --omit=dev --json`):**
   - Observed: **`0` vulnerabilities** (`critical: 0`, `high: 0`, `moderate: 0`, `low: 0`, `info: 0`).
2. **SAST Code Analysis (`semgrep --config p/owasp-top-ten`):**
   - Scanned: `107` git-tracked files across `242` OWASP Top 10 rules (`python`, `ts`, `kotlin`, `dockerfile`, `json`, `bash`).
   - Observed Findings: **`1` warning** on `android-gnss-companion/app/src/main/AndroidManifest.xml` (`exported_activity` on launcher `MAIN`/`LAUNCHER` activity, standard for launcher entrypoints). **`0` SQL injection, XSS, SSRF, path-traversal, or auth-bypass findings** across backend & frontend codebases.
3. **Secrets & Credential Hygiene (`gitleaks detect --source . --no-git`):**
   - Scanned: `424.25 MB` across working workspace.
   - Observed: `2` regex hits on SHA-256 hex hashes keyed `"tokenizer.json"` / `"tokenizer_config.json"` inside `data/v5/assistant_model_manifest.json` (confirmed false positives — model file SHA-256 digests, not credentials). **`0` genuine leaked secrets/tokens/keys.**
4. **Filesystem Vulnerabilities & Container Config (`trivy fs --scanners vuln,misconfig .`):**
   - Application library CVEs: **`0` vulnerabilities** (`backend` / `frontend` dependencies).
   - Dockerfile hardening baseline misconfigs: `backend/Dockerfile` (`1` low/info check), `backend/postgres.Dockerfile` (`2`), `frontend/Dockerfile` (`1`).
5. **Path-Traversal & Storage Isolation Controls Added in V5.1:**
   - `/api/v1/offline-slm/{file_path:path}` resolves paths with `.resolve().is_relative_to(base_dir)` — tested cleanly via `test_v51_offline_slm_endpoints_prevent_path_traversal` (`404` on `/api/v1/offline-slm/../../ner/main.py`).
   - `/api/v1/offline-places` SHA-256 upgraded to `"5.1"` covering 20 place safety metadata fields and national/state `emergency_contacts`.
   - `routeshield_offline_maps_v1` IndexedDB remains strictly isolated from queued field reports (`ner-field-reports`).
