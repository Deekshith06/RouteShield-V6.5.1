# RouteShield NER — Hackathon Pitch, Live Demo Script & Technical Judge Q&A

## 1. Three-Minute Executive Pitch

Every monsoon season, landslides and flash floods across India's eight North Eastern states cut off medical oxygen, fuel, and grain convoys along steep mountain highways while cellular dead zones render cloud-only navigation useless.

**RouteShield NER** solves this using **pure software and verified open Earth observation data**—zero mandatory proprietary GPS trackers:

1. **True 8-State Topology:** We extracted `71,129` directed road edges across all eight NER states (`123` districts), explicitly merging the North Bengal NH-10/NH-27 corridor so Sikkim connects continuously to Assam and the Seven Sisters.
2. **Physics + Real Disaster AI:** Instead of synthetic training curves, our balanced Random Forest hazard scorer trains on `467` verified NASA COOLR landslide events paired with `30 m` Copernicus DEM slope/relief and Open-Meteo ERA5 precipitation (`0.9395` calibrated chronological ROC-AUC vs `0.8930` threshold baseline), alongside live GloFAS river-discharge flood exposure.
3. **Six-Mode State-Aware Routing (`123 ms` p50):** Enforces bridge tonnage, bridge height, HGV restrictions, and OSM turn bans across Risk-Weighted, Essential Commodity, Emergency, Vehicle-Restricted, Fastest, and Shortest paths.
4. **Offline-First Navigation & Field PWA:** Drivers download SHA-256-verified regional graph packs (`ner-central-corridor`, individual state packs, or full NER), route locally inside a Web Worker with turn-by-turn guidance, snap noisy fixes with HMM Viterbi map-matching, bound tunnel dead reckoning to `60s / 200m`, and queue geotagged hazard photos offline in IndexedDB.
5. **Enterprise Governance:** 7-role `scrypt` + signed-token RBAC, immutable `audit_logs`, least-privilege PostgreSQL roles, sliding-window rate limiting, and explicit labels separating simulated fleet telemetry from real hardware GNSS streams.

## 2. Live 7-Minute Judge Demo Flow

1. **Executive GIS (`/`):** Compute a route (`Guwahati -> Imphal`), toggle `Risk`, `Flood`, `COOLR` landslides, and `Monsoon scenario`, inspect Essential Commodity Triage recommendations and ML Evidence tab.
2. **Offline Navigation (`/offline-map`):** Download a SHA-256-verified regional pack (`ner-central-corridor`), turn off network connectivity (`Offline`), compute an offline Web Worker A* detour with turn-by-turn steps, and trigger bounded tunnel Dead Reckoning.
3. **Field Reporter (`/field-report`):** Submit an offline hazard pin + notes while disconnected (`Pending Sync`), reconnect, and sync idempotently into PostGIS (`Synced`), then verify in Operator RBAC Review Queue.

## 3. Tough Technical Judge Q&A (Grounded Strictly in Evidence)

- **Q: Is this predicting real-world annual landslide probability?**
  - **A:** No. NASA COOLR is a presence-only reported catalog biased toward inhabited roads, and we train on a 1:4 spatiotemporally buffered sampling design (`>=30 km` or `>14 days`). Outputs represent calibrated relative hazard susceptibility, not absolute failure probability—always presented as risk-informed alternatives, never safety guarantees.
- **Q: Does browser geolocation give true satellite GNSS pseudorange / NavIC status?**
  - **A:** No. W3C `navigator.geolocation` can return Wi-Fi, cell, or fused OS fixes; our PWA labels every fix honestly as `browser_geolocation`. For genuine GNSS silicon constellation telemetry (`GPS/GLONASS/Galileo/BeiDou/IRNSS-NavIC`), we provide the optional `android-gnss-companion` Kotlin bridge (`android_native_gnss`), marked **BLOCKED** for physical-device test until hardware is connected.
- **Q: What is the honest Technology Readiness Level (TRL)?**
  - **A:** **TRL 5 (Software-Verified Pre-Field)**. End-to-end algorithms, real 8-state OSM+DEM+ERA5+COOLR ingestion, PostgreSQL/PostGIS RBAC, Web Worker offline routing, and headless Chromium offline PWA flows are verified; physical Android GNSS reception and live regional field trials await physical deployment.
