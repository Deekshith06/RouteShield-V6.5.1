# V5 Adversarial Failure Discovery & Defect Repair Report

## Deliberately Discovered & Repaired V5 Defects

1. **`Active guidance` Displayed Alongside `No fix`:**
   - *Reproduced:* V4 [`RouteSheet.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/RouteSheet.tsx) hardcoded `"Active guidance"` while `startNavigation()` fabricated coordinates at `hubs[origin]`.
   - *Fixed:* Implemented strict 12-state `TurnNavigator`; without valid fix UI displays `"Waiting for location"` and allows non-live step preview only (`waitingForLocationShownWithoutFix: true`, `activeGuidanceBlockedWithoutFix: true`).
2. **Simulated Sample Fix Wiped Out by React Effect Re-Subscription:**
   - *Discovered:* Playwright verification caught `10_v5_active_guidance_with_fix_and_svg.png` remaining in `"Waiting for location"` / header `"No fix"` even after injecting Guwahati coordinates from `SettingsView`, because toggling `navigating` re-subscribed to `gpsController.subscribe(...)` which overwrote local `gpsState` with `gpsController.latestFix = null`.
   - *Repaired:* Routed `injectControlledPositionFix` through `gpsController.ingestRawPosition(..., source: "simulated_test")` in [`AppContext.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/AppContext.tsx) and snapped test coordinates to `activeRouteEdges[0].coords[0]` in [`SettingsView.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/SettingsView.tsx); Playwright confirmed `activeGuidanceWithControlledFix: true` and `matched_gps (±9m)`.
3. **Desktop Header Search Bar Overlap on `Offline maps` at 1280 px:**
   - *Discovered:* Visual inspection of `05_v5_offline_readiness_verified.png` showed top-bar `!isMapScreen` omnibox overlapping `Reports` / `Operations` tabs at 1280 px.
   - *Repaired:* Gated top-bar secondary omnibox to `hidden 2xl:block` in [`AppShell.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/AppShell.tsx); confirmed clean header spacing in `05` and `09`.
4. **Clipped `Fuel km` Input in `280 px` RouteSheet:**
   - *Discovered:* Visual inspection of `02_v5_waiting_for_location_svg_junction.png` showed `"Fuel..."` input clipped beside `"Full journey maneuvers (143)"`.
   - *Repaired:* Placed `Remaining fuel range (km)` onto its own compact flex row in [`RouteSheet.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/RouteSheet.tsx); confirmed unclipped rendering in `10` and `11`.
5. **WCAG `axe-core` Violations (`label-content-name-mismatch`, `aria-prohibited-attr`, Dark `--primary` Contrast):**
   - *Discovered:* Initial Dark Mode Playwright Axe runs flagged `label-content-name-mismatch` on the voice button (`Mute voice guidance` vs visible `Voice off`), `aria-prohibited-attr` on the live GPS `<Marker>` `<div>` without `role="img"`, and dark `--primary: #547DA6` `< 4.5:1` contrast.
   - *Repaired:* Fixed `RouteSheet.tsx` `aria-label`, added `role="img"` to [`MapCanvas.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/MapCanvas.tsx#L634), and lightened dark `--primary` to `#7AA8D6` in [`styles.css`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/styles.css#L80). Final Axe check achieved `lightCriticalSerious: []` and `darkCriticalSerious: []`.
6. **Same-Node A* Detour Misclassification & Unknown Facility False Positives:**
   - *Discovered:* Hospitals located within the origin/destination snap node threw `Origin and destination snap to the same node` in `astarSearch` and were wrongly tagged `unreachable_no_road`; queries like `"Find Atlantis Super Hospital"` matched all hospitals before proper-noun token enforcement.
   - *Repaired:* Fixed `routeServiceDiscovery.ts` (`<= 120 m` / same-node -> `road_verified`) and `offlineSearch.ts` (`properNameTokens` filter); verified Brahmaputra river-isolated North Bank hospital accurately ranked `unreachable_no_road` behind reachable hospital, and `Find Atlantis Super Hospital` cleanly abstained.
7. **Dataset Class Skew & Spurious Hindi Match on `"petrol"`:**
   - *Discovered:* Early balanced-less `build_dataset.py` collapsed non-place intents to 1 row (`macro F1: 0.2424`), and `multilingual.ts` flagged English `"petrol"` queries as `HI`.
   - *Repaired:* Rebuilt balanced `9,262 / 830 / 920` splits (`test_locked_accuracy: 0.9554`, `macro_f1: 0.9691`) and scoped Romanized Hindi markers by word boundaries (`/\bpetrol\s+pump\b/`).
