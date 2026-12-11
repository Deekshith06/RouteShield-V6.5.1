# V6.1 Owner-Reproduced Failure Root Cause Analysis

## Reproduced Defects vs. Root Causes

1. **Stale Application & Service Worker Version (`5.2.0` instead of `6.1.0`)**
   - **Root Cause:** `frontend/vite.config.ts` and `frontend/src/buildInfo.ts` still embedded `'5.2.0'`, causing Safari/browser caches and Settings diagnostics to display outdated version metadata.
   - **Fix:** Unified version `'6.1.0'` across `vite.config.ts`, `buildInfo.ts`, `sw.ts` (`SW_REVISION = '6.1.0'`), `backend/ner/contracts.py` (`NetworkStatus.backend_version`), and `backend/ner/main.py`, with non-destructive Service Worker cache updates preserving downloaded maps, places, Q4 AI weights, and reports.

2. **Missing Selected Teal Route Line When Offline**
   - **Root Cause:** `MapHomeView.tsx` bound `fastestGeo` and `detourGeo` only to `route?.fastest.geojson` / `route?.detour.geojson`, falling back to `{ features: [] }` offline when only `offlineRoute` existed, and `FitRoute` / `collectBounds` in `MapCanvas.tsx` only inspected `fastest` and `detour`.
   - **Fix:** Added fallback to `edgesToFeatureCollection(offlineRoute.*.edges)`, expanded `collectBounds` / `FitRoute` / `CameraControllerBridge` across `[fastest, detour, remainingRoute, completedRoute]`, and added the explicit **Route overview** control button.

3. **Hidden / Incomplete Essential-Service Map Overlays (14 -> 18) & Missing Category Styling**
   - **Root Cause:** GeoJSON properties omitted `category` and `markerColor`, `serviceLayers` lacked `telephone`, `emergency_phone`, `ambulance_station`, and `rest_area` as separate toggles (only 14 keys), and controls were hidden inside a collapsed `Layers` menu.
   - **Fix:** Extracted unified `frontend/src/serviceLayersCatalog.ts` with all **18** individually selectable categories, added a visible top-center **Nearby Services Bar** (`Hospitals`, `Fuel`, `Emergency`, `Phone`, `Food`, `Stay`, `Repair`, `More (18)` + 5 scopes), loaded/shown counts, honest zero-result banners (`"No mapped locations in this area."` / `"Service data not installed."`), and rich interactive facility popups (`Copy location`, distance/detour, limitations).

4. **Disconnected Assistant AI Install & Map-Display Binding**
   - **Root Cause:** Assistant lacked an integrated capability readiness matrix and browser installer button; map-intent queries like `"Show hospitals on my map"` and `"Show the next junction"` returned text without toggling map overlays or preview state.
   - **Fix:** Added the **6-capability AI Readiness Matrix** + **`Install offline AI assistant`** button in `AssistantPanel.tsx`, and bound `mapLayerHint`, `assistantHighlights`, and `openJunctionPreview` from `assistantTools.ts` cleanly to `AppContext`.

5. **Below-the-Fold Weather Strip & Preview Next Disabled Boundaries**
   - **Root Cause:** `Corridor weather forecast` rendered beneath maneuver cards / route comparison prose; preview `Prev`/`Next` lacked disabled boundary guards.
   - **Fix:** Moved `renderCorridorWeather()` above the fold in both planning and active HUD views in `RouteSheet.tsx` and added `disabled` step boundary states to `Prev`/`Next`.
