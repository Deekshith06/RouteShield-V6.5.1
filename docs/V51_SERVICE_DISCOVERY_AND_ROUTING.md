# V51-008 — Topological Service Discovery & Road-Verified Routing (`V51-014` to `V51-018`)

## Remediations in `frontend/src/routeServiceDiscovery.ts` & `frontend/src/offlineRouter.ts`
1. **Honest Road-Snap & Barrier Verification (`verifyFacilitySnapToRoad`):**
   - Exported `findNearestNode` from `offlineRouter.ts`.
   - Facilities `> 350 m` from the nearest routable node in the offline graph pack are marked `unreachable_no_road` (`restrictedOrBlocked: true`) rather than claiming road reachability.
   - When start/facility snap resolves to the same graph node (`<= 120 m` / `same node` error), facilities within `<= 45 m` report `road_verified` while facilities `> 45 m` off-axis report `approximate_road_association` instead of blindly fabricating zero detour.
2. **3-State Fuel & EV Charging Range Enum (`fuelRangeStatus`):**
   - Replaced ambiguous boolean checks with `"confirmed_eligible" | "confirmed_ineligible" | "unknown_reachability" | "not_applicable"`.
   - Applies strict fuel/charging reachability checks exclusively to `fuel` and `charging_station`.
3. **Objective Ranking Modes (`ServiceRankMode`):**
   - Explicitly separates `"detour"`, `"nearest_road"`, `"fastest_road"`, `"next_ahead"`, `"near_destination"`, and `"within_fuel_range"` so drivers asking for "fuel within 15 km range" vs "hotel near destination" rank along distinct objectives.
4. **Hospital vs Clinic Truthfulness:**
   - Emergency hospital routing (`find_reachable_hospital`) searches `["hospital"]` strictly first; only if 0 hospitals exist along the corridor (and `strictHospitalOnly` is false) does it disclose mapped `clinic` records with explicit warning: *"emergency treatment capability unverified"*.
5. **Genuine Cancellation (`discoverServicesAlongRouteAsync`):**
   - Cooperatively yields and respects `AbortSignal` before/during candidate A* verification.
