# RouteShield NER — User & Operator Manual (`v2.1.0`)

## 1. Navigation & Appearance Shell

- **Responsive Workspace:** Desktop displays a collapsible navy navigation rail (`Map`, `Directions`, `Offline maps`, `Live tracking`, `Satellite status`, `Reports`, `Operations`, `Settings`), global destination/hub/coordinate search bar (`#global-place-search`), live status indicators (`Online`/`Offline`, GPS accuracy, offline map readiness), and a `Light` / `Dark` / `System` theme selector. Mobile (`< 768 px`) uses a compact bottom tab bar and expandable route sheet.
- **Theme Persistence Offline:** Choosing `Light`, `Dark` (Charcoal Dark), or `System` persists to `localStorage` and switches both application chrome and MapLibre vector tile styling cleanly without resetting calculated routes, downloads, or GPS recording.

## 2. Map & Route Planning (`/`, `/directions`)

- **Hub, Coordinate, & Corridor Selection:** Search or choose among 11 regional hubs (`Guwahati`, `Shillong`, `Silchar`, `Dimapur`, `Kohima`, `Imphal`, `Aizawl`, `Agartala`, `Gangtok`, `Itanagar`, `Dibrugarh`) covering all 8 Northeast states (`71,129` directed edges, `12` canonical OSM turn restrictions).
- **Route Modes & Monsoon Risk:** Select **Fastest**, **Shortest**, or **Risk-informed**, plus specialized options (`Emergency response`, `Essential commodity supply`, `Vehicle-restricted corridor`), hazard aversion (`Low`, `Balanced`, `Conservative`), truck weight/height constraints, and hypothetical monsoon rainfall simulation.
- **Route Comparison & Active Turn-by-Turn Guidance:** Compare primary and baseline routes side-by-side (`Distance`, `ETA`, estimated hazard deltas) and click **Start navigation** for maneuver-by-maneuver guidance with optional Web Speech voice prompts (`Voice on` / `Voice off`).

## 3. Offline Maps & Readiness Verification (`/offline-map`)

- **One-Tap Corridor or All-NER Downloads:** Download `All 8 Northeast States` (`ner-all`), `Central NER Corridor` (`ner-central-corridor`), or individual state packages. Resumable queue downloads bounded batches with automatic HTTP `429`/`503` `Retry-After` backoff, Pause / Resume / Retry / Cancel controls, and IndexedDB tile checkpointing (`routeshield_offline_maps_v1`, `routeshield_offline_downloads_v1`).
- **SHA-256 Graph Verification & Readiness Check:** Every region graph is SHA-256 verified before promoting into the offline Web Worker A* router (`routingWorker`). Use **Check offline readiness** to verify installed packs, vector tile caches, offline place search index, and Service Worker caching (`sw.js`), and **Verify route offline** to test zero-network Web Worker routing.

## 4. Live Tracking, Satellites, & Authorized Fleet (`/tracking`, `/satellites`)

- **Personal GPS Recording:** Start, pause, resume, or stop location tracking (`browser_geolocation`), follow position with live horizontal accuracy ring on the map, suppress stationary GPS jitter (`< 3.5 m`), track elapsed time/distance/filtered vs. raw fixes, and export `GPX` or diagnostic `JSON`. Sign-out stops location listeners immediately.
- **Genuine Satellite Status:** Web browsers do not expose raw satellite ephemerides, azimuth/elevation, C/N0, or NavIC constellation locks; browsers display an honest unavailable state without fabricated satellites. Import an exported Android GNSS Companion `JSON` diagnostic file (`v2.1.0-satellites`) to plot real `GPS`, `GLONASS`, `Galileo`, `BeiDou`, and `NavIC/IRNSS` sky coordinates.
- **Fleet Separation:** Public view clearly tags demonstration vehicles as `SIMULATED`; enrolled real devices require authenticated sign-in (`Settings` or `Operations`).

## 5. Field Incident Reports (`/field-report`) & Operations Workbench (`/operations`)

- **Field Reporting PWA:** Queue hazard incidents (`Landslide`, `Flash Flood`, `Washout`, `Subsidence`, `Pothole`, `Blockage`) offline with severity (`1–5`), passability, pin-tap minimap or GPS coordinates, notes, callsign, and optional compressed JPEG photo (`<= 900 KB`). Drafts persist per operator in IndexedDB and sync idempotently (UUID + SHA-256 payload digest) upon authentication and connectivity restoration.
- **Operations & Settings:** Review live corridor metrics, geofence alerts, district connectivity, emergency commodity triage, Random Forest + Platt calibrated model metrics, and operator incident verification/reconciliation (`Operations`); manage appearance, offline storage checks, and authentication (`Settings`).
