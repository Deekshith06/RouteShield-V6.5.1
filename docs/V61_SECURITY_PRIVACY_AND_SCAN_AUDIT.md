# V6.1 Security, Privacy & Static Analysis Audit

## Automated Scan Summary
1. **`npm audit --omit=dev` (Frontend Production Dependencies):**
   - Result: **`0` vulnerabilities**.
2. **`trivy fs` (Dependencies & Container Misconfigurations):**
   - `frontend/package-lock.json`: **`0` vulnerabilities**.
   - `frontend/Dockerfile` & `backend/Dockerfile`: **`0` misconfigurations** (both enforce dedicated non-root `USER caddy` / `USER ner`).
   - `backend/postgres.Dockerfile`: `1` `DS-0002` HIGH alert (container starts as root cleanly only to fix ownership via self-compiled Go 1.27+ `gosu` binary before exec'ing `postgres` as unprivileged UID).
3. **`gitleaks detect --source . --no-git --max-target-megabytes 5`:**
   - Reported `8` matches total, all verified **false positives** (`0` real credentials): 2 SHA-256 file hashes inside `data/v5/assistant_model_manifest.json` (`tokenizer.json`, `tokenizer_config.json`) and 6 historical JSON audit logs referencing those same two hashes.
4. **`semgrep scan --config auto` on Core Source (`backend/`, `frontend/`, `android-gnss-companion/`):**
   - `frontend/`: **`0` findings**.
   - `backend/ner/`: **`0` findings**.
   - Non-runtime/expected items (`2`): `android-gnss-companion/app/src/main/AndroidManifest.xml:19` (`exported="true"` required for Android launcher `MAIN` Activity) and `backend/tools/benchmark_routes.py:23` (dev benchmarking CLI script).

## Runtime Privacy & Safety Boundaries
- Assistant queries execute **100% locally** once installed (`IndexedDB` + WASM ONNX Q4 + `OfflinePlaceSearchIndex`); prompts and GPS coordinates are not sent to external commercial LLM APIs.
- All assistant facility names, phone numbers, road directions, and operating hours pass `verifyAssistantResponseFacts` fail-closed validation (`assistantTools.ts`).
