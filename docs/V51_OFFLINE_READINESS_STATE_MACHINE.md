# V51-005 — Offline Readiness & Persistent Provisioning State Machine (`V51-007` to `V51-011`)

## 1. Unified Provisioning Coordinator (`frontend/src/provisioningCoordinator.ts`)
Replaces fragmented fire-and-forget downloads in V5 with one persisted finite-state machine (`routeshield_provisioning_state_v51`):

```
CONSENT_REQUIRED -> STORAGE_CHECK -> QUEUED -> DOWNLOADING -> VERIFYING -> ACTIVATING -> SELF_TEST -> READY
                                             |              |            |
                                             +--> PAUSED    +--> FAILED  +--> PARTIALLY_READY
                                             +--> RETRYING                      (retryMissingResources)
```

### Package Profiles & Consent Gating
1. **`maps_only` (~28 MB):** Vector tiles + A* road graph + offline place hub index (`essential services` not marked complete).
2. **`maps_essential_services` (~42 MB):** Maps + SHA-256 verified essential places (`ner_essential_services` regional subset) + official `112`/SEOC `emergency_contacts` + compact trained intent classifier.
3. **`complete_offline_package` (~42 MB + explicit opt-ins):** Maps, essential services, classifier self-test, plus opt-in checkboxes ONLY for optional **Local Generative AI ONNX Q4** (`~340 MB`) and **Offline Vosk Voice** (`~45 MB`). Never auto-downloads large weights without explicit user opt-in.

## 2. Atomic Verification & Partial Recovery (`frontend/src/offlineStorage.ts`)
- **Tiles Verified by Entry:** `downloadRegionalOfflineBundle` checks every `manifest.urls` cache entry before promotion; `runOfflineReadinessCheck` validates every `expectedTileUrls` entry rather than trusting `caches.has(tileCacheName)`.
- **Essential Places Non-Silent Handling:** If `requireEssentialPlaces` is set and `/api/v1/offline-places` fails with HTTP/network error, verified tiles are preserved under `installedProfile: 'maps_only'`, `resourcesStatus.places = 'failed'`, and readiness explicitly reports `status: 'incomplete'` (`PARTIALLY_READY`) with `retryEssentialPlacesForRegion(region)` allowing recovery of ONLY missing places/contacts without re-downloading tiles.
- **Canonical V5.1 SHA-256 Checksum (`backend/ner/main.py` + `frontend/src/offlineSearch.ts`):** Hashes all 20 safety fields (`placeId`, `sourceRecordId`, `sourceProvider`, `category`, `subcategory`, `lon`, `lat`, `name`, `localName`, `district`, `state`, `phone`, `phoneVerifiedType`, `openingHours`, `services`, `vehicleAccessibility`, `roadAssociation`, `lastSourceUpdate`, `dataConfidence`, `sourceReference`) plus sorted national & state `emergency_contacts`.

## 3. Verified AI Runtime Honesty (`V51-009`)
- `localStorage.routeshield_local_llm_installed = '1'` is NEVER accepted by `runOfflineReadinessCheck`.
- Tier 1 requires `verifyClassifierReadiness()` live inference verification on `routeshield-tfidf-logreg-intent-v5.json`.
- Tier 2 requires `getVerifiedLocalAiRuntimeState()` checking non-empty `CacheStorage` SLM artifacts (`routeshield-slm-onnx-v51`) paired with a verified live token-generation self-test digest.
