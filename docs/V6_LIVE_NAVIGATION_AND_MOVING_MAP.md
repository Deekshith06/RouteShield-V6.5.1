# V6 Live Navigation, Moving Map, ETA & Multi-Stop Guidance

## 1. Real-Time Moving Map & Camera Follow State Machine
Implemented in [`frontend/src/AppContext.tsx`](../frontend/src/AppContext.tsx), [`frontend/src/MapCanvas.tsx`](../frontend/src/MapCanvas.tsx), and [`frontend/src/components/MapHomeView.tsx`](../frontend/src/components/MapHomeView.tsx):

- **4 Explicit Camera Modes (`CameraMode`):** `'heading_up' | 'north_up' | 'overview' | 'free'`.
  - Default active guidance transitions from `'overview'` / `'free'` into `'heading_up'` (pitched 38° along smoothed heading, zoom 14.2) via `startNavigation()`.
  - Any user drag/pan (`onMoveStart` with `originalEvent` in MapLibre) triggers `onUserPanStart` -> immediately sets `followLocation = false` and `cameraMode = 'free'` so user panning never fights auto-follow.
  - A floating **`Recenter`** button appears cleanly whenever `cameraMode === 'free'` or `navigating && !followLocation`, restoring `'heading_up'` via `recenterNavigationCamera()`.
- **Deadband-Filtered Direction Arrow:** `smoothedHeadingDeg` applies an 8° deadband filter (`abs(delta) >= 8`) using valid GPS bearing or active edge heading, rotating the directional vehicle glyph without jitter.

## 2. Completed vs. Remaining Route Split & Maneuver Highlighting
- `MapHomeView.tsx` splits `activeRouteEdges` at `navProgress?.currentEdgeIndex ?? 0`:
  - `completedRoute`: traversed route edges (`#64748B` muted stroke).
  - `remainingRoute`: upcoming route corridor (`--route-primary`).
  - `highlightedSegment`: active step (`navProgress.activeStep`) or previewed step (`steps[previewStepIndex]`) sliced cleanly from `[startEdgeIndex, endEdgeIndex + 1]`.

## 3. Honest Telemetry, Speed-Calibrated ETA & Clock Time
- `TurnNavigator` in [`frontend/src/turnByTurn.ts`](../frontend/src/turnByTurn.ts) tracks:
  - `originalDistanceM`, `distanceTravelledM`, `distanceToTurnM`, `remainingDistanceM`, `remainingEtaSec`, `estimatedArrivalTimeMs` (`now + remainingEtaSec * 1000`), `observedSpeedMps`, `accuracyM`, and `lastValidFixTimestampMs`.
  - UI surfaces clock ETA alongside `"Estimated arrival time — live traffic unavailable"` to maintain strict truthfulness offline.
- **Pause / Resume (`pauseNavigation` / `resumeNavigation`):** Suspends maneuver state progression cleanly with explicit `PAUSED` badge on the HUD and floating map status pill.

## 4. Multi-Stop Waypoints & Off-Route Preservation
- `AppContext.tsx` extracts a shared `computeMultiLegRoute(pts)` helper used by both:
  1. `addStopToCoordinates(...)` (with confirmation prompt via `pendingRouteReplace` when navigation is already active), and
  2. Automatic `OFF_ROUTE` rerouting inside `handlePositionUpdate(...)` reading `waypointsRef.current` so intermediate stops are never dropped on local recalculation.
