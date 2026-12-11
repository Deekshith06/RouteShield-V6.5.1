# V6 Multi-Layer Nearby Essential Services & Clustering Design

## 1. 14 Toggleable Cartographic Overlay Layers
Managed via `serviceLayers` (`DEFAULT_SERVICE_LAYERS`, all 14 keys off cleanly by default to avoid map clutter) in [`frontend/src/AppContext.tsx`](../frontend/src/AppContext.tsx) and rendered through [`frontend/src/components/MapHomeView.tsx`](../frontend/src/components/MapHomeView.tsx) and [`frontend/src/MapCanvas.tsx`](../frontend/src/MapCanvas.tsx):

1. `hospital` — Hospitals
2. `fuel` — Fuel stations
3. `charging_station` — EV charging
4. `telephone` — Emergency telephones
5. `police` — Police stations
6. `fire_station` — Fire stations
7. `restaurant` — Food & restaurants
8. `hotel` — Hotels & lodging
9. `car_repair` — Vehicle & tyre repair
10. `pharmacy` — Pharmacies
11. `drinking_water` — Drinking water
12. `toilets` — Toilets
13. `emergency_other` — Ambulance stations & clinics
14. `traffic_signals` — Mapped OSM traffic signals & stops (from [`data/v5/ner_junctions_v6.json`](../data/v5/ner_junctions_v6.json))

## 2. Display Scopes & Bulk Actions
- **5 Display Scopes (`ServiceLayerScope`):** `along_route` (within 8 km of route corridor), `ahead` (edges ahead of `currentEdgeIndex`), `near_destination` (within 15 km of route end), `nearby` (within 20 km of GPS fix / origin hub), and `viewport` (active map bounds).
- **`Hide all` & `Restore`:** `hideAllServiceLayers()` snapshots active toggles into `prevServiceLayersRef` so `restorePreviousServiceLayers()` brings back the exact selection in one tap.

## 3. MapLibre Native Clustering & Interactive Popups
- `servicesGeoJson` renders on an independent clustered MapLibre source (`cluster: true`, `clusterMaxZoom: 13`, `clusterRadius: 42`) with theme-aware tokens.
- Clicking any unclustered facility symbol triggers `onSelectServiceId(placeId)`, opening a clean detail dialog (`Navigate`, `Add stop`, `Call` if verified phone present, coordinates, opening hours status, and source record ID).
