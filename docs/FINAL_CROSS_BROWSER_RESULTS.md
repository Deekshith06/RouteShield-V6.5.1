# RouteShield NER — Cross-Browser Visual Map & Feature Compatibility Report (Sections 7–8)

**Audit Date:** 2026-11-27  
**Verification Harness:** [`scripts/verify_cross_browser_visuals.mjs`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/verify_cross_browser_visuals.mjs) + [`scripts/run_phase13_playwright.mjs`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/run_phase13_playwright.mjs)

---

## 1. Visual Map Rendering Bug Discovery & Root-Cause Fix

Initial screenshot inspection of `artifacts/screenshots/01_executive_gis_desktop.png` revealed an empty black/dark-slate rectangle behind the hub labels despite HTTP 200 backend APIs. Investigation traced three concrete causes:
1. **`maplibre-gl` 6.19.0 Missing Production Worker URL (`Worker failed to load`):** In Vite production bundles, `maplibre-gl` falls back to relative `new URL('./maplibre-gl-worker.mjs', import.meta.url)` which 404s to `index.html`, halting tile & GeoJSON geometry parsing entirely. Fixed by importing `'maplibre-gl/dist/maplibre-gl-worker.mjs?url'` and calling `setWorkerUrl(maplibreWorkerUrl)` in [`frontend/src/MapCanvas.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/MapCanvas.tsx), adding `*.mjs` to Workbox precache [`frontend/vite.config.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/vite.config.ts), and serving `.mjs` as `application/javascript`.
2. **Self-Hosted District Polygons & Offline CSP Basemap Parity:** Added `/api/v1/boundaries/districts` (`123` topology-simplified NER district polygons) in [`backend/ner/main.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/main.py) rendered beneath MVT roads, eliminating reliance on external Carto styles blocked by `connect-src 'self'`.
3. **WebGL Buffer Preservation & WCAG Link Contrast:** Enabled `canvasContextAttributes={{ preserveDrawingBuffer: true, antialias: true }}` across operations and field maps, and added underline/contrast styling on `.maplibregl-ctrl-attrib-inner a` in [`frontend/src/styles.css`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/styles.css) resolving the sole `axe-core` `serious` (`link-in-text-block`) violation.

---

## 2. Automated Cross-Browser Pixel, CSP & Viewport Matrix (`cross_browser_visual_report.json`)

Every browser rendered under strict CSP (`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' ws: wss:`) against live PostGIS vector tiles and `71,129`-edge routing:

| Browser / Viewport | Page Errors / CSP Violations | Boundaries (`200`) / MVT Tiles (`200`) | Canvas Size & Non-Dark Pixel Count | Unique Colors / Luma StdDev | Hubs Rendered & Horizontal Overflow | Offline Worker Route & Axe Critical/Serious |
|---|---|---|---|---|---|---|
| **Chromium `1440×900`** | `0` / `0` | `3` / `10` | `822×938`, `14,662` px | `160` colors / `18.45` | `11` hubs / `0 px` | **PASS** / `0` violations |
| **Firefox `1440×900`** | `0` / `0` | `1` / `14` | `822×944`, `14,660` px | `159` colors / `17.94` | `11` hubs / `0 px` | **PASS** / N/A |
| **WebKit `1440×900`** | `0` / `0` | `1` / `12` | `822×884`, `14,645` px | `155` colors / `18.48` | `11` hubs / `0 px` | **PASS** / N/A |
| **Chromium Tablet `820×1180`** | `0` / `0` | — | `529×938`, `12,165` px | `144` colors / `18.99` | `11` hubs / `0 px` | **PASS** |
| **Chromium Android `360×800`** | `0` / `0` | — | `342×478`, `13,172` px | `200` colors / `22.71` | `11` hubs / `0 px` | **PASS** |
| **WebKit iPhone `390×844`** | `0` / `0` | — | `372×478`, `13,531` px | `207` colors / `22.26` | `11` hubs / `0 px` | **PASS** |

---

## 3. Browser Capability & Graceful Fallback Matrix

| Capability (`getBrowserOfflineCapabilities()`) | Chromium | Firefox | WebKit (Safari) | Verified UI / Outbox Fallback |
|---|---|---|---|---|
| Service Worker (`navigator.serviceWorker`) | `true` | `true` | `true` | Active precache + offline routing shell |
| Persistent Storage (`navigator.storage.persist`) | `true` | `true` | `true` | Guarded optional call; UI notifies if unavailable |
| Speech Synthesis (`window.speechSynthesis`) | `true` | `true` | `true` | Checkbox disables cleanly with *"Visual Turn Guidance Only"* when absent |
| Background Sync (`ServiceWorkerRegistration.prototype.sync`) | **`true`** | **`false`** | **`false`** | [`FieldReporterPWA.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/FieldReporterPWA.tsx) surfaces clear foreground IndexedDB retry notice when `Background Sync` is `false` |

Rendered visual evidence saved in [`01_executive_gis_desktop.png`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/screenshots/01_executive_gis_desktop.png), [`02_executive_triage_tab.png`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/screenshots/02_executive_triage_tab.png), [`03_offline_navigation_worker_route.png`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/screenshots/03_offline_navigation_worker_route.png), [`04_field_reporter_mobile_offline.png`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/screenshots/04_field_reporter_mobile_offline.png), [`05_executive_gis_mobile.png`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/screenshots/05_executive_gis_mobile.png), [`cross_firefox_desktop.png`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/screenshots/cross_firefox_desktop.png), [`cross_tablet_desktop.png`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/screenshots/cross_tablet_desktop.png), [`cross_webkit_desktop.png`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/screenshots/cross_webkit_desktop.png), and `artifacts/videos/*.webm`.
