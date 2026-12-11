# V5.2 Full Regression & Verification Report

## Automated Test & Verification Matrix (All Executed After Final Code Edits)

| Suite / Check | Command / Script | Result | Notes |
|---|---|---|---|
| **Backend Pytest Suite** | `.venv/bin/pytest -q` (PostGIS `ner_fresh` + `ner_test`) | **64 passed, 0 failed** (`66.52s`) | Covers routing parity, turn restrictions, offline packs, `/api/v1/services/search`, RBAC, security, migrations |
| **Frontend Unit & Component Tests** | `cd frontend && npm test` (Vitest) | **55 passed (12 files)** (`5.69s`) | Includes new [v52AuditRemediation.test.tsx](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/v52AuditRemediation.test.tsx) (`6` tests) |
| **Frontend Typecheck & Production PWA Build** | `cd frontend && npm run build` | **EXIT 0** (`3.89s` + `1.58s` SW) | `27` Workbox precache entries (`dist/sw.js`), `__APP_VERSION__ = 5.2.0` |
| **Deployed TypeScript Assistant E2E Eval** | `eval_v52_complete_assistant.mjs` | **`32 / 32` (`100%`)** + **`99.13%`** / **`98.21%`** intent | Zero failures across greetings, help, OOD, missing DB/GPS, no route, multilingual, safety, multi-turn |
| **All 8 NER State Full-Journey Replay** | `node ml-assistant/work/replay_full_journeys.mjs` | **8 / 8 corridors 100% arrival**, **7 / 7 stress PASS** | `0` non-monotone drops, `<= 4 m` step distance error, `12/12` road-verified corridor services per state |
| **Cross-Browser & 20-Step Zero-Connectivity E2E** | `node scripts/verify_v52_complete_acceptance.mjs` | **ALL assertions `true`** + MP4 walkthrough | Chromium, Firefox, WebKit: `0px` desktop/mobile overflow, `0` critical/serious Axe violations (Light + Dark) |
| **Browser ONNX Q4 Streaming SHA-256 & Offline E2E** | `node scripts/verify_browser_onnx_q4.mjs` | **EXIT 0 (`Setup state: READY`)** | Verified 64 KiB streaming SHA-256 over `769.6 MB` `model_q4.onnx`, WASM self-test, cold offline queries |
| **Phase 8 Multi-Model & Quantization Benchmark** | `ml-assistant/eval_v52_models.py` | **60 prompts benchmarked** | Base `35.42%` vs Merged FP16 `70.83%` vs Android ONNX INT4 `62.50%` on `locked_v51` subset |
| **Android Companion Build, Unit Tests & Lint** | `gradle --no-daemon testDebugUnitTest lintDebug assembleDebug` | **BUILD SUCCESSFUL** (`53` tasks) | Includes new conversational/help/OOD Android unit tests |
| **Android API 34 Offline Emulator Test** | `routeshield_api34` (`svc wifi/data disable`) | **PASS** | APK installed & launched cold offline without runtime errors |
| **Frontend Prod Dependencies (`npm audit`)** | `npm audit --omit=dev --json` | **0 vulnerabilities** (`129` prod deps) | [v52_npm_audit.json](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/reports/v52_npm_audit.json) |
| **Semgrep SAST Scan** | `semgrep --config auto` (`93` tracked files) | **0 app findings** (`1` standard launcher activity notice) | Standard Android `MAIN`/`LAUNCHER` exported activity only; [v52_semgrep.json](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/reports/v52_semgrep.json) |
| **Trivy Filesystem Scan** | `trivy fs` | **0 vulns, 0 misconfigs** | [v52_trivy_fs.json](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/reports/v52_trivy_fs.json) |
| **Gitleaks Secret Scan** | `gitleaks detect --no-git` | **0 real secrets** (`4` tokenizer SHA-256 hex digests) | Verified all 4 matches are model SHA-256 checksums; [v52_gitleaks.json](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/reports/v52_gitleaks.json) |
| **Codebase Knowledge Graph (`graphify`)** | `graphify update .` | **`2,616` nodes, `6,272` edges, `188` communities** | Updated `graphify-out/` AST graph after final edits |
