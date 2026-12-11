# RouteShield NER — Offline Download & Package Consistency Verification

## 1. Resumable Architecture & Atomic Activation

- **Workflow (`offlineDownloadManager.ts` + `offlineStorage.ts`):**
  - Prominent primary CTA: **Download all Northeast maps** (`ner-all` covering Arunachal Pradesh, Assam, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim, Tripura, plus Siliguri connector corridors), with per-state secondary packs (`ner-central-corridor`, individual states).
  - Pre-download disclosure shows estimated bytes, available storage quota (`navigator.storage.estimate()`), region coverage, and storage eviction disclosure.
  - Supports Pause, Resume, Retry, Cancel, duplicate-download deduplication, automatic online recovery (`window.addEventListener('online')`), and HTTP `429`/`503` exponential backoff honoring `Retry-After`.
  - **Fix Applied During Adversarial Verification:** Added `flushCkpt()` inside `AbortError` pause handling (`offlineStorage.ts:636`) and checkpoint flushing every `4` tiles so pausing before every `12`th tile preserves already-cached tile URLs across reloads/restarts.
  - **Isolation & Safety:** `routeshield_offline_maps_v1` IndexedDB store is strictly separated from `ner-field-reports` outbox; canonical SHA-256 verification and generation match run *before* replacing any previously valid working offline pack. Valid empty-edge MVT tiles (`200 OK`, `0` bytes, `application/x-protobuf`) are accepted while HTML/JSON captive-portal payloads fail closed.

## 2. Adversarial Test Matrix Results

Verified across [`classicPremiumUi.test.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/classicPremiumUi.test.tsx), [`hardcoreAdversarial.test.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/hardcoreAdversarial.test.tsx), [`offlineNavigation.test.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineNavigation.test.ts), [`verify_classic_premium_ui.mjs`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/verify_classic_premium_ui.mjs), [`run_phase13_playwright.mjs`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/run_phase13_playwright.mjs), and [`test_turn_restriction_completeness.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/tests/test_turn_restriction_completeness.py):

| Scenario | Verified Behavior |
|---|---|
| Live 207-tile regional pack (`ner-central-corridor`) + Readiness + Zero-network A* | Downloaded in Chromium (`12` turn steps offline, `Offline Web Worker calculation` verified) & `Check offline readiness` reports green across all 5 checks |
| HTTP `429` (`Retry-After`) & `503` recovery | Resumes remaining tiles without redownloading cached tiles (`classicPremiumUi.test.tsx`) |
| Duplicate parallel download request | Returns single active promise (`startOrResume('assam')`) cleanly |
| Tampered graph SHA-256 / Generation mismatch / Captive-portal HTML 200 | Rejected before promotion; prior working generation (`5`) preserved intact |
| 50% Pause abort -> reload checkpoint resume | Checkpoint (`localStorage`) + staged CacheStorage tiles retained; resumes only missing tiles |
| Insufficient device storage / Denied `storage.persist()` | Fails closed before download when quota + 30% headroom unavailable; continues gracefully when `persist()` returns `false` |
| Offline place search index & server vs worker A* parity | `test_real_ner_fresh_graph_pack_server_vs_offline_corridor_parity` passed (`57/57` backend suite) |
