# V6.1 Route Line Rendering, Bounds Fitting & Overview Repair

## Changes Implemented
- **`frontend/src/components/MapHomeView.tsx`:**
  - Computed `fastestGeo` and `detourGeo` using `edgesToFeatureCollection(offlineRoute.fastest.edges)` / `edgesToFeatureCollection(offlineRoute.detour.edges)` whenever live backend `route` is absent (offline cold start or offline-first local computation).
  - Added an explicit **`Route overview`** control button (`localCamActions.current?.fitRouteBounds()`) alongside `My location`, `Layers`, camera mode toggle, and NER corridor recenter.
  - Relocated the `"Road display capped at 14,000 segments"` notice to bottom-left (`bottom-14 md:bottom-12`) so top-center service controls never collide.
- **`frontend/src/MapCanvas.tsx`:**
  - Updated `collectBounds`, `FitRoute`, and `CameraControllerBridge` props to accept `Features | GeoJSON.FeatureCollection` across `[fastest, detour, remainingRoute, completedRoute]`.
  - Updated `service-points-circle` styling to resolve per-category colors via `['coalesce', ['get', 'markerColor'], ...]`.

## Verification
- Visual confirmation in Chromium light & dark modes (`09_route_weather_planning.png`, `11_route_line_overview.png`, `23_offline_cold_dark_verified.png`) shows continuous teal selected corridor alignment from Guwahati through Dimapur and Kohima to Imphal (`467.7 km`) both online and offline.
