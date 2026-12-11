# V51-007 — Real 8-State Full-Journey Replay Report (`V51-012`, `V51-013`)

Executed against the complete unified `ner-all` road network (`33,808` nodes, `71,129` directed edges, `11,267` real OSM places) via [`scripts/replay_full_journeys.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/replay_full_journeys.ts), saved to [`ml-assistant/reports/v51_full_journey_replay.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/reports/v51_full_journey_replay.json).

## 1. Root Cause Defect Discovered & Repaired During Replay
Initial replay across all 8 Northeast states exposed two genuine bugs:
1. Unbounded segment-index fractions fixed previously still left short urban connectors triggering false `skippedTurnAmbiguous` holds near Guwahati (`travelledM: 4,521 m`, `crossTrackM: 1,880 m`, stalling all 6 Guwahati corridors at ~1%–4.6%). Cause: `minExpectedSec` used low OSM link speed limits (`30–50 km/h * 0.55`) instead of comparing physical implied speed (`roadOffset / dtSec`) against realistic vehicle motion.
2. Remediated in [`frontend/src/turnByTurn.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/turnByTurn.ts) (`impliedRoadSpeedMps > 55 || loopShortcutJump` + `60m` arrival envelope).

## 2. Observed Full-Corridor Results (After Final Fix)

| Corridor (State Transition) | Edges | Maneuvers | Router Dist (km) | Steps Dist (km) | Error (m) | Fixes Replayed | Final % | Reached Arrival | Off-Route | Road-Verified Services |
|---|---|---|---|---|---|---|---|---|---|---|
| **Assam -> Manipur (Guwahati -> Imphal)** | `451` | `91` | `467.7` | `467.7` | `1` | `591` | `100%` | **true** | false | `12 / 12` |
| **Assam -> Arunachal Pradesh (Guwahati -> Itanagar)** | `368` | `53` | `313.22` | `313.22` | `4` | `437` | `100%` | **true** | false | `12 / 12` |
| **Assam -> Meghalaya (Guwahati -> Shillong)** | `102` | `20` | `98.27` | `98.27` | `1` | `120` | `100%` | **true** | false | `12 / 12` |
| **Assam -> Mizoram (Silchar -> Aizawl)** | `87` | `16` | `172.18` | `172.18` | `3` | `145` | `100%` | **true** | false | `12 / 12` |
| **Assam -> Nagaland (Guwahati -> Kohima)** | `370` | `69` | `332.92` | `332.92` | `0` | `444` | `100%` | **true** | false | `12 / 12` |
| **Assam -> Sikkim (Guwahati -> Gangtok)** | `597` | `139` | `521.71` | `521.71` | `2` | `699` | `100%` | **true** | false | `12 / 12` |
| **Assam -> Tripura (Silchar -> Agartala)** | `232` | `41` | `275.42` | `275.43` | `2` | `292` | `100%` | **true** | false | `12 / 12` |
| **Assam Internal Trunk (Guwahati -> Dibrugarh)** | `401` | `55` | `433.58` | `433.57` | `1` | `540` | `100%` | **true** | false | `12 / 12` |

## 3. Targeted Stress Suite Verification (`all_stress_passed: true`)
- **Unequal `[10 m, 990 m]` multi-segment edge projection:** Reported `10 m` travelled (`expected ~10 m`, V5 baseline defect was `250 m`). **PASS**.
- **Stationary GNSS jitter (`speed < 1.0 m/s`, `< 4 m`):** Travelled stabilized at `11 m`, zero spurious step advance. **PASS**.
- **Intentional turn-miss off-route (`+0.003 deg` lateral offset):** Detected `offRoute: true`, `crossTrackM: 334 m`. **PASS**.
- **Temporary GNSS degradation (`degraded: true`):** Transitioned cleanly to `LOCATION_DEGRADED` instead of showing active GNSS guidance. **PASS**.
- **Pause/Resume lifecycle:** Position updates while `PAUSED` suppressed (`null`). **PASS**.
- **Hairpin bend turn detection:** Produced `["depart", "uturn", "arrive"]`. **PASS**.
- **Real OSM hospital road snap verification:** `Agile Hospitals Pvt Ltd` -> `reachability: "road_verified"`, `roadM: 8792`. **PASS**.
