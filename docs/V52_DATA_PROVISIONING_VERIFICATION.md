# V5.2 Data Provisioning & Integrity Verification

## Dataset & Artifact Parity
Verified across local repository files, PostgreSQL `ner_fresh`, SQLite bundle, and `/api/v1/offline-places`:
- **Total Essential Services Records (`ner-all`):** `11,267` real OpenStreetMap Northeast India + Siliguri connector facilities.
- **Canonical `/api/v1/offline-places?region=ner-all` SHA-256 Digest:**
  `c486fb62aeb35352a6c1dc3d1ab05c7b8e47659457370619551b42d6107d417e` (Python-vs-WebCrypto exact parity verified).
- **Selected State Sub-pack Counts:** `assam`: `7,136`; `meghalaya`: `1,650`; `manipur`: `940`.
- **SQLite (`data/v5/ner_places_v5.sqlite`):** `PRAGMA integrity_check = ok`, `11,267` rows.
- **Road Network Graph (`ner-all`):** `71,129` directed road edges across all 8 Northeast states + connector, `33,808` nodes.
- **Offline Map Vector Tiles (`ner-all`):** `963` zoom 6–10 `.pbf` tiles.

## Provisioning Flow & Fixes Implemented in V5.2
1. **Streaming SHA-256 Verification for Multi-Hundred-MB ONNX Weights ([streamingSha256.ts](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/streamingSha256.ts)):**
   - Implemented pure TypeScript FIPS 180-4 `StreamingSha256`, `sha256StreamHex`, and `sha256ResponseHex`.
   - Processes multi-hundred-MB downloads (including the `769,602,739`-byte `onnx/model_q4.onnx`) incrementally in `64 KiB` stream chunks using `fRes.clone()`, eliminating the V5.1 full-file `ArrayBuffer` heap spike during integrity validation before writing into `CacheStorage`.
2. **Backend Rate-Limit Headroom for Full 963-Tile Provisioning ([main.py](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/main.py)):**
   - Earlier Playwright provisioning observed `HTTP 429` (`Retry-After: 23s`–`33s`) around tile `556/963` because `NER_TILE_RATE_LIMIT` defaulted to `600` requests per 60s while `ner-all` contains `963` tiles.
   - Raised default `NER_TILE_RATE_LIMIT` from `"600"` to `"1500"` per 60s; re-running [verify_v52_complete_acceptance.mjs](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/verify_v52_complete_acceptance.mjs) cached all `963/963` tiles straight through (`SETUP_STATE=READY`) without hitting rate-limit stalls.
3. **Per-Capability Readiness Matrix ([offlineStorage.ts](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineStorage.ts)):**
   - `runOfflineReadinessCheck()` reports granular booleans under `capabilities` (`maps`, `routing`, `geographicSearch`, `emergencyContacts`, `essentialServicesDb`, `intentClassifier`, `conversationalModel`, `voiceRecognition`, `textToSpeech`) plus deduplicated `placesCount` and a non-destructive `repairEssentialPlacesStore()` helper.
4. **Build Version & Safe Cache Update Lifecycle ([buildInfo.ts](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/buildInfo.ts), [sw.ts](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/sw.ts), [SettingsView.tsx](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/SettingsView.tsx)):**
   - Injected `__APP_VERSION__` (`5.2.0`), `__BUILD_COMMIT__`, and `__BUILD_TIME__` via [vite.config.ts](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/vite.config.ts), displayed under Settings -> About, with a safe Service Worker update action (`SKIP_WAITING`) that preserves user packs, tracks, and outbox stores.
