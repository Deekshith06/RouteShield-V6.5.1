# V5.2 Zero Local Places Root Cause & Remediation

## Root Causes Identified
1. **Disabled First-Launch Guided Setup ([Dashboard.tsx](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/Dashboard.tsx)):**
   - First-launch detection explicitly forced `setSetupOpen(false)`, leaving new browser sessions with `0 local places` unless users manually navigated to `Offline maps` and triggered setup.
2. **Stale Same-Session Index Refresh ([AppContext.tsx](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/AppContext.tsx) & [OfflineSetupModal.tsx](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/OfflineSetupModal.tsx)):**
   - Completing provisioning in `OfflineSetupModal` updated IndexedDB packs and tiles, but did not refresh `placesIndex` inside `AppContext` unless a hardcoded `'ner-all'` region reloaded later, and `AppContext` did not subscribe to `provisioningCoordinator`.
3. **Single-Pack Index Loading & Undeduplicated Multi-Region Counting ([offlineStorage.ts](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineStorage.ts)):**
   - Regional packs could overwrite or ignore companion state packs rather than loading a merged `placeId`-deduplicated `OfflinePlaceSearchIndex`, and `runOfflineReadinessCheck()` needed unique ID counting alongside `missing` / `loading` / `ready` / `corrupt` status classification.
4. **Missing Online Fallback & Ambiguous Empty Results ([assistantTools.ts](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/assistantTools.ts) & [main.py](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/main.py)):**
   - When `placesIndex.size === 0`, the assistant returned `"No matching facility was found in the downloaded data."` regardless of whether the local DB was missing (`placesStatus === "missing"`), loading (`"loading"`), corrupt (`"corrupt"`), or whether the backend was reachable online via HTTP.

## Engineering Fixes
- **Backend Online Fallback ([main.py](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/main.py)):**
  - Updated `_v5_data_dir()` to prefer directories containing `ner_essential_services.json` or `ner_places_v5.sqlite`.
  - Added `GET /api/v1/services/search` querying cached `ner_essential_services.json` or PostGIS `essential_services` with strict ontology filtering (`category`, `subcategory`, `subcategories`), optional `state` filtering, text relevance scoring, and geodesic Haversine sorting.
- **Unified IndexedDB & Reactivity ([offlineStorage.ts](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineStorage.ts), [AppContext.tsx](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/AppContext.tsx)):**
  - Added `loadAllEssentialPlacesMerged()`, unique `placeId` readiness counting, and `repairEssentialPlacesStore()`.
  - Exposed `placesStatus`, `placesError`, `refreshPlacesIndex`, and `repairPlacesDatabase` in `AppContext`, wired to `provisioningCoordinator.subscribe()`, `activatePack()`, and `removePack()`.
- **Permission-Based Onboarding ([Dashboard.tsx](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/Dashboard.tsx), [OfflineSetupModal.tsx](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/OfflineSetupModal.tsx)):**
  - Re-enabled permission-based first-launch modal offering `Essential offline setup` (~35–48 MB), `Complete offline AI setup` (+ ~785 MB), and `Set up later` without auto-downloading before explicit consent.

## Verified Evidence
- `testC_onlineFallbackWorksWithZeroLocal: true` (returns real hospitals via `/api/v1/services/search` with `0` local places).
- `testD_essentialProvisioningReady: true` & `testE_sameSessionNonZeroPlaces: true` (transitions in-session from `0` to `11,267 local places` without page reload).
- `testF_coldRestartRestored11267: true` (offline cold reload restores `11,267 local places`).
