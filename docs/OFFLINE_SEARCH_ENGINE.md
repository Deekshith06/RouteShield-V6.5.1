# Offline Geographic Search & Route-Aware Service Discovery

## Engine Design
- **Place Index (`offlineSearch.ts`):** [`OfflinePlaceSearchIndex`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineSearch.ts) indexes all downloaded facilities in browser memory from IndexedDB `routeshield_offline_places_v2` (and mirrors the `7.0 MiB` FTS5 + R*Tree `data/v5/ner_places_v5.sqlite` schema for backend/native parity). Supports:
  - Category, subcategory, state, district, and coordinate (`lat, lon`) queries
  - Reviewed typo normalization (`guwhati -> guwahati`, `impal -> imphal`, `shilong -> shillong`) and Hindi/Devanagari/Hinglish domain aliases (`haspatal / अस्पताल`, `dawai / दवाई`, `petrol pump`, `thana`, `dhaba / खाना`)
  - Proper-noun verification guard so unknown named searches (`"Find Atlantis Super Hospital"`) return empty matches (`"No matching facility was found in the downloaded offline database"`) rather than returning arbitrary same-category hospitals.
- **Route-Aware Discovery (`routeServiceDiscovery.ts`):** [`discoverServicesAlongRoute`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/routeServiceDiscovery.ts) projects facilities onto active route edges (`distanceFromRouteM`, `aheadOnRoute`), accounts for optional remaining `fuelRangeKm` bounds, and runs local A* over `OfflineGraphIndex` to compute true `detourDistanceM` and `detourEtaSec` instead of misleading straight-line Haversine distance.
  - Same-node origin/destination proximity (`<= 120 m`) resolves cleanly as `road_verified` (`+0.0 km`, `+0 min`).
  - Disconnected islands/north-bank facilities without a road crossing (tested explicitly against North Bank Brahmaputra node `20 -> 21` in `v5IntelligentNavigation.test.tsx`) are explicitly labeled `unreachable_no_road` and ranked behind `road_verified` hospitals.

## Backend APIs (`backend/ner/main.py`)
- `/api/v1/emergency-contacts`: Serves verified national & 8-state SEOC contact directory.
- `/api/v1/offline-places`: Serves canonicalized `11,267`-place NER catalog with deterministic SHA-256 parity digest verified client-side before promotion.
