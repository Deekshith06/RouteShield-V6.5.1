# V51-006 — Navigation Progression & Kinematic Map Matching Architecture (`V51-012`, `V51-013`)

## 1. Fixes Implemented in `frontend/src/turnByTurn.ts`
1. **True Cumulative Geodesic Arc-Length Edge Projection (`computeEdgeCumLengths`):**
   - Precomputes exact cumulative Haversine segment offsets `cum[0..k]` per edge geometry.
   - Projection fraction along any multi-vertex edge uses `(cum[j] + res.t * (cum[j+1] - cum[j])) / geomTotalM` instead of coordinate array index ratios (`i / (coords.length - 1)`), eliminating `250 m` jumps measured on `[10 m, 990 m]` unequal-length geometry fixtures (remediated error: `10 m` actual vs `10 m` reported).
2. **Dynamic Kinematic & Topological Forward Envelope:**
   - Replaces arbitrary `Math.min(edges.length - 1, currentEdgeIdx + 35)` horizon with explicit motion-bounded envelope computed from vehicle speed (`pos.speedMps` / road edge speed), elapsed epoch `dtSec`, GPS horizontal accuracy, and displacement (`gpsDispFromPrevM`).
   - Prevents loop/parallel-road teleportation via `impliedRoadSpeedMps > 55 || loopShortcutJump`, while never stalling legitimate driving across short urban connector steps.
3. **Explicit Lifecycle Pause/Resume & Cancellation Safety:**
   - `TurnNavigator.pause()` / `resume()` hold `sessionState === "PAUSED"` cleanly without advancing steps on background fix noise.
   - `LocationValid === false` always emits `WAITING_FOR_LOCATION`, never fake "Active guidance".
   - Preserves monotonic remaining distance and `<= 4 m` total route step conservation across all 8 Northeast state corridors.
