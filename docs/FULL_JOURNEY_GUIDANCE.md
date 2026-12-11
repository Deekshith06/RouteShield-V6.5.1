# Full-Journey Automatic Progress Tracking & Location Safety

## Root Cause Reproduced from Pre-V5 State
Inspection of V4 [`RouteSheet.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/RouteSheet.tsx) and [`AppContext.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/AppContext.tsx) confirmed two safety defects:
1. `RouteSheet` rendered an unconditional `"Active guidance"` badge whenever `navigating === true`, even when the top instrument strip displayed `"No fix"`.
2. Calling `startNavigation()` without a live GPS fix defaulted `navProgress` to `hubs[origin]`, faking vehicle progression on route step 1.
3. [`TurnNavigator.updatePosition`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/turnByTurn.ts#L714-L885) previously scanned all route edges globally each tick (allowing loop/parallel jumps) and omitted an automatic off-route local rerouting trigger.

## Implemented 12-State Navigation Session Machine

[`TurnNavigator`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/turnByTurn.ts) tracks the full journey lifecycle across all 12 required states:
- `ROUTE_READY`
- `WAITING_FOR_LOCATION`
- `NAVIGATING`
- `APPROACHING_MANEUVER`
- `EXECUTING_MANEUVER`
- `MANEUVER_COMPLETED`
- `OFF_ROUTE`
- `RECALCULATING`
- `LOCATION_DEGRADED`
- `ARRIVED`
- `PAUSED`
- `STOPPED`

### Invariants Enforced
1. **No Fix -> `WAITING_FOR_LOCATION`:** When `locationValid === false` (or `gpsState.latestFix` is `null` or `stale`), `TurnNavigator` returns `WAITING_FOR_LOCATION`, `completedStepIds: []`, `arrived: false`, and freezes automatic progression while permitting non-live maneuver preview (`Preview step i of N (non-live)`).
2. **Forward-Monotonic Map Projection:** Edge matching restricts search to a bounded forward horizon `[currentEdgeIdx .. min(len-1, currentEdgeIdx + 35)]` with heading-mismatch penalties (`> 75 deg` adds `+85 m` cost) and stationary jitter guards (`speed < 1.0 m/s` & `< 4.0 m` displacement suppresses backward slippage and repeat speech).
3. **Adaptive Speed-Scaled Advance Warnings:** Announcement thresholds dynamically scale with current speed (`m/s`) and maneuver complexity rather than hardcoded static distances across highway trunk speeds vs low-speed urban turns (`initial`, `early`, `approaching`, `immediate`, `post_turn`).
4. **Automatic Offline Rerouting on `OFF_ROUTE`:** Two consecutive reliable cross-track deviations beyond `max(65m, min(200m, 55m + accuracyM))` transition to `OFF_ROUTE`, triggering [`AppContext.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/AppContext.tsx#L428-L445) to set `RECALCULATING` and compute a replacement local A* route via Web Worker (throttled at 6s cooldown) with incremented `routeRevision` and cancelled stale speech.
5. **Separated Simulation Tools:** Tunnel dead-reckoning (`Simulate tunnel DR (+10s test)`) and sample fix injection (`Inject controlled sample trace fix (Guwahati)`) are isolated exclusively inside `Settings -> Simulation & Field Testing Tools` ([`SettingsView.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/SettingsView.tsx#L229-L262)), and routed through [`gpsDiagnostics.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/gpsDiagnostics.ts) `ingestRawPosition` so subscriber refreshes preserve simulated fixes cleanly without masquerading as hardware GNSS.

## Verification Results
- Vitest ([`v5IntelligentNavigation.test.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/v5IntelligentNavigation.test.tsx)): Verified `WAITING_FOR_LOCATION` blocking, stationary jitter speech suppression, manual landmark non-advancement, forward-monotonic step completion, `ARRIVED` (`remainingDistanceM: 0`), `OFF_ROUTE` detection, local A* rerouting, and absence of `Simulate tunnel DR` in normal HUD.
- Playwright [`v5_verification_report.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/v5-design/v5_verification_report.json): `waitingForLocationShownWithoutFix: true`, `activeGuidanceBlockedWithoutFix: true`, `tunnelButtonRemovedFromNormalNav: true`, `tunnelButtonInsideSettingsTestHarness: true`, `activeGuidanceWithControlledFix: true`.
