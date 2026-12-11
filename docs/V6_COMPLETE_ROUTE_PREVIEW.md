# V6 Complete Route Preview (Strict State Isolation)

## 1. Architecture & State Separation Guarantee
Implemented across [`frontend/src/turnByTurn.ts`](../frontend/src/turnByTurn.ts), [`frontend/src/AppContext.tsx`](../frontend/src/AppContext.tsx), and [`frontend/src/components/RouteSheet.tsx`](../frontend/src/components/RouteSheet.tsx):

- **Pure Planned Metrics Helper (`computePreviewStepMetrics`):** Derives step index, total steps, step distance, planned travelled distance, planned remaining distance, planned remaining duration, and projected arrival timestamp (`nowMs + plannedRemainingEtaSec * 1000`) exclusively from the static `steps` array — zero mutation of `TurnNavigator` live progression state or `navProgress`.
- **Available Before Starting Live Navigation & During Pause/Wait:**
  - In `ROUTE_READY` (`Route options` sheet), users open the **`Preview route`** control immediately when any route (`route` or `offlineRoute`) exists.
  - Inside `NAVIGATING` (including `WAITING_FOR_LOCATION` when GPS fix is unavailable), users toggle **`Preview`** / **`Live HUD`** without altering live localization mode.
- **Interactive Controls:**
  - `Prev`, `Play` / `Pause`, `Next`, playback speed (`1x`, `2x`, `4x`), `Start live`, and `Close`.
  - Automated preview playback timer (`1800ms / previewSpeed`, min `450ms`) advances `previewStepIndex` only; never injects fake GPS fixes into `gpsController`, never writes tracks, and never sends fleet telemetry.
- **Map Synchronization:** Selecting or stepping in preview focuses `MapCanvas` via `localCamActions.current.flyTo(pStep.maneuverPoint[0], pStep.maneuverPoint[1], 14)` and highlights the previewed edge span cleanly.
