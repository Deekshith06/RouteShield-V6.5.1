# Offline Provisioning, Integrity Verification & Service Worker Strategy

## End-to-End Offline Package Architecture
[`OfflineSetupModal.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/OfflineSetupModal.tsx), [`offlineDownloadManager.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineDownloadManager.ts), and [`offlineStorage.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineStorage.ts) unify maps, routing graphs, essential services, and emergency contacts into one transactional flow:

1. **Pre-Flight Check & Explicit Consent:**
   - Displays exact coverage (`All 8 Northeast States & Siliguri Connector`, `71,129` edges), storage breakdown (`~35 to 48 MB` maps/graph/services vs `~350 MB` optional WebGPU Qwen2.5-0.5B MLC), live `navigator.storage.estimate()` quota (`10240 MB` observed in headless Chromium), and explicit **"Works 100% offline"** vs **"Requires signal when needed"** disclosures before downloading.
2. **Staged Atomic Promotion (`ner-all` Verified in Chromium):**
   - Downloads `/api/v1/offline-tiles` (`963` MVT tiles on `ner-all`, generation 6), `/api/v1/offline-graph` (`71,129` edges), `/api/v1/offline-places` (`11,267` facilities + NER official emergency contacts), verifies SHA-256 checksums (`verifyGraphPackIntegrity`, `sha256PlacesHex`) before promoting IndexedDB stores (`routeshield_offline_maps_v1`, `routeshield_offline_places_v2`) and versioned CacheStorage (`ner-tiles-gen-*`).
3. **Isolation & Resilience:**
   - Queued field incident reports (`ner-field-reports` IndexedDB) remain strictly separate from regional map packs.
   - HTTP `429`/`503` `Retry-After` handling, sub-batch pause/resume checkpoints, corrupt-bundle rejection (`sha256` mismatch), and captive-portal HTML rejection are unit-tested and Playwright-verified.
   - Vite PWA (`vite-plugin-pwa`, [`sw.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/sw.ts)) precaches **26 build entries (`9701.67 KiB`)** including self-hosted `IBM Plex Sans`/`JetBrains Mono` fonts and `routeshield-intent-clf-v5.json` (`1.125 MB`, `maximumFileSizeToCacheInBytes: 8 MiB`).
