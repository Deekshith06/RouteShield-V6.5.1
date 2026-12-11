# V4 Performance Investigation & Remediation Report

All metrics were measured directly by `scripts/verify_v4_reconstruction.mjs` against the production Vite build served with strict CSP (`127.0.0.1:18109` -> FastAPI/PostGIS `127.0.0.1:8000`).

## Before (V3 Baseline) vs After (V4 Reconstructed)

| Metric | V3 Reported | V4 Measured | Root Cause & Remediation |
|---|---|---|---|
| **Initial shell load (`initialShellMs`)** | `1166 ms` | `929 ms` | Eliminated duplicate main-thread graph indexing on startup; streamlined shell DOM. |
| **Map canvas ready (`mapReadyMs`)** | N/A | `951 ms` | Single `OperationsMap` instance mounted directly under top bar. |
| **Route ready (`routeReadyMs`)** | `4848 ms` | `285 ms` | **Root cause discovered & fixed:** `backend/ner/main.py:route()` cached `RouteResponse` keyed only by `snapshot.revision`, returning stale expired `valid_until` timestamps when `SNAPSHOT_TTL` elapsed and forcing `AppContext.tsx` into 12-second poll retries. Evicting expired `route_cache` entries cut route readiness by **94% (`4848 ms -> 285 ms`)**. |
| **Theme switch (`themeSwitchMs`)** | `652 ms` | `91 ms` | **7x faster:** Lightweight CSS token swap + single style update without recreating unrelated workers or map controllers. |
| **Offline worker workflow (`offlineWorkerInteractionMs`)** | `7444 ms` | `6919 ms` | Measures full UI roundtrip (click `Verify route offline` -> navigate to `Explore` -> render Web Worker route); `OfflineRoutingClient.loadPack()` now defers main-thread `buildOfflineGraphIndex` lazily until `getLoadedIndex()` is requested, avoiding duplicate 71k-edge indexing. |
| **JS Heap (`jsHeapUsedMB`)** | `189.8 MB` | `159.3 MB` (first run) / `214.6 MB` (post multi-pack download) | Peak heap after downloading both `ner-all` (71,129 edges) and `ner-central-corridor` (33,524 edges) in the same session; initial post-offline-pack idle heap reduced from `189.8 MB` to `159.3 MB` via lazy fallback indexing. |
