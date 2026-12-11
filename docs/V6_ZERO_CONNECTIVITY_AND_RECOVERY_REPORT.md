# V6 Zero-Connectivity Operation & Recovery Report

## 1. Strict Cold Offline Verification Methodology
Verified end-to-end inside [`scripts/verify_v6_acceptance.mjs`](../scripts/verify_v6_acceptance.mjs) using persistent Chromium storage (`userDataDir`) where the FastAPI backend process is killed (`SIGKILL`) and the local HTTP proxy rejects every `/api/*` request with `503 Simulated zero-connectivity offline` before launching a fresh browser context (`pageB`):

1. **Cold Restore of Local Provisioned State:** Restored all `11,267` IndexedDB essential places, vector tile cache (`963` tiles), `71,129` road edges, and `882` cached OSM junctions without backend connectivity.
2. **Local Worker Route & Turn Guidance:** `Compute locally (ner-all)` + `Start navigation` correctly enters `WAITING_FOR_LOCATION` when GPS fix is absent (never claiming active progress without location).
3. **Controlled Fix & Pause/Resume:** Injecting controlled trace fixes enters `Active guidance`, updates remaining distance/duration/clock ETA + `"Estimated arrival time — live traffic unavailable"`, supports `Pause` / `Resume`, and preserves multi-stop waypoints on off-route recalculation.
4. **Offline Weather Honesty & Assistant Queries:** Serves cached Open-Meteo checkpoints explicitly labeled `Cached weather (X min ago)` when previously fetched online (or explicit unavailable offline when uncached), answers distance/ETA queries accurately, and abstains on fictitious facilities (`Atlantis Super Hospital`).
5. **Graceful Reconnect Recovery:** Restarting the backend restores `Online` header status automatically in a resumed session without restarting or clearing active route data.
