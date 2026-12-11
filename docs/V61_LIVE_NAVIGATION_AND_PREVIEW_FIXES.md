# V6.1 Live Navigation, Moving-Map HUD & Complete Route Preview Fixes

## Route Preview Remediation (`RouteSheet.tsx` & `AppContext.tsx`)
- Labeled planned inspection explicitly as **`Route preview — planned journey.`** without falsifying live GPS progress or telemetry upload.
- Added proper `disabled` boundary attributes on `Prev` (`stepIndex <= 0`) and `Next` (`stepIndex >= totalSteps - 1`) controls.
- Verified stepping forward and backward across maneuvers in Playwright (`Step 25 of 125`, `routePreviewFullStepped: true`, `10_route_preview_steps.png`) with live orange active-segment highlighting on MapLibre.

## Live Moving-Map Navigation HUD Verification
- Pressing `Start navigation` without a fix honestly displays **`Waiting for location`** (`20_nav_waiting_location.png`).
- Injecting controlled trace fixes updates the HUD to **`Active guidance`** (`±9 m`), rotates heading-up camera mode, places the vehicle marker on the active corridor link (`21_nav_active_moving_vehicle.png`), and shows nearby fuel alert banners (`Petrol pump`).
- Pressing `Pause` suspends automatic maneuver progression (`Navigation paused`, `22_nav_pause_suspended.png`) until `Resume` is pressed.
- Backend and frontend arrival times continue carrying explicit disclosure: `Estimated arrival time — live traffic unavailable`.
