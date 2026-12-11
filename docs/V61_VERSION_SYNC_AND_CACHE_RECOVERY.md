# V6.1 Version Synchronization & Non-Destructive Cache Recovery

- **Frontend Revision:** `APP_BUILD_INFO.version === '6.1.0'` (`frontend/src/buildInfo.ts`, `frontend/vite.config.ts`).
- **Service Worker Revision:** `SW_REVISION = '6.1.0'` with `GET_SW_VERSION` message handler (`frontend/src/sw.ts`) wired to `window.__ROUTESHIELD_SW_STATE__` and React state in `frontend/src/main.tsx` and `frontend/src/AppContext.tsx`.
- **Backend API Revision:** `NetworkStatus.backend_version = "6.1.0"` returned by `GET /api/v1/status` (`backend/ner/contracts.py`, `backend/ner/main.py`, typed in `frontend/src/api.ts`).
- **Settings Diagnostics Ledger (`#settings-about` in `SettingsView.tsx`):** Displays build revision (`6.1.0`), active SW revision, pending update install trigger (`applySwUpdate`), backend version, local places count, and active offline region.
- **Preservation Guarantee:** Cache Storage buckets (`routeshield-tiles-*`, `routeshield-slm-onnx-v51`) and IndexedDB packs/reports remain untouched during Workbox precache activation.
- **Cache-Control Headers in Serving Harness:** `index.html`, `/`, and `sw.js`/`sw.mjs` are served with `Cache-Control: no-cache, no-store, must-revalidate` so browsers reliably receive V6.1 SW updates without manual DevTools clearing.
