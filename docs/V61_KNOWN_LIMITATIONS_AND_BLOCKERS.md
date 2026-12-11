# V6.1 Known Limitations, Honest Data Boundaries & Blocked Gates

## Explicitly Blocked Verification Gates
1. **Physical Android GNSS Handset RF Testing (`BLOCKED`)**
   - `adb devices` showed 0 physical hardware handsets attached; while API 34 emulator E2E (`verify_android_emulator.py`) passed startup, permission toggles, telemetry upload/401/offline queuing, diagnostic export, lifecycle, and offline ONNX+SQLite search, real multi-constellation RF reception (NavIC/IRNSS L5, GPS, Galileo, BeiDou, GLONASS CNR/multipath) remains **BLOCKED** pending physical device availability.
2. **Native macOS Safari WebDriver UI Scripting (`BLOCKED`)**
   - `safaridriver` binary is present and responsive, but macOS Safari rejected WebDriver session creation unless interactive user setting `Developer -> Allow remote automation` is enabled. Cross-browser WebKit layout and overflow parity were verified cleanly via Playwright WebKit instead.

## Dataset & Runtime Limitations (Never Hidden or Fabricated)
- **Sparse / Zero Subcategories in OpenStreetMap NER Extract (`11,267` total records):**
  - `ambulance_station`: **`0`** records; `rest_area`: **`0`** records; `telephone`: **`3`** records; `emergency_phone`: **`2`** records; `charging_station`: **`8`** records. Selecting these displays `"No mapped locations in this area."` when empty.
- **Unverified Facility Metadata:** Many OSM records lack `opening_hours` (`Operating status: Unknown`) or `phone` (`Tel: Not recorded`); clinics do not imply 24/7 emergency trauma surgical readiness.
- **No Live Road Traffic / Speed Feeds:** ETAs carry the disclosure `Estimated arrival time — live traffic unavailable`.
- **Street-Level Junction Photography:** Offline turn previews display OSM vector topology diagrams cleanly with transparent notice when licensed Mapillary/street photos are absent at a junction.
- **WebSocket Proxy Note in Local Test Harness:** Node test static proxy in `verify_v61_acceptance.mjs` proxied `/api/*` HTTP requests only, causing `/ws/telematics` upgrade warnings in console logs during test harness runs (handled gracefully by HTTP polling fallback; production Nginx/Caddy/dev Vite proxies `/ws/`).
