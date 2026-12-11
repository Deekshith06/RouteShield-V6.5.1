# Release Candidate Checklist — RouteShield NER

- [x] **Baseline & Git Provenance Preserved:** `main` (`bcd35d6`) untouched; all upgrades developed cleanly on `dev/routeshield-ner`.
- [x] **All 8 NER States Verified:** Arunachal Pradesh, Assam, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim (with North Bengal NH-10/NH-27 connector), Tripura (`71,129` directed edges, `123` districts).
- [x] **Real Disaster Data & Model Card:** `467` NASA COOLR events + `1,868` buffered road background rows + Copernicus 30m DEM + 119 Open-Meteo ERA5 cells; chronological ROC-AUC `0.9395`, PR-AUC `0.8901`; presence-only & coarse-rain caveats documented in [`MODEL_CARD.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/MODEL_CARD.md).
- [x] **6-Mode Restricted Routing Verified:** Independent Dijkstra oracle + Hypothesis fuzzing + vehicle weight/height/HGV & turn restrictions.
- [x] **Offline PWA Verified End-to-End in Chromium:** SHA-256 verified regional graph pack, offline Web Worker routing (`18.7 ms local`), turn-by-turn steps (`31` steps), HMM map matching, bounded tunnel DR (`60 s / 200 m`), and offline->online incident sync.
- [x] **Camera Snap-to-Fix Honesty Gate:** Disabled cleanly (`NO_UNVERIFIED_NER_STREETVIEW_DATASET`); no fabricated visual localization.
- [x] **Security, RBAC & Privacy Audited:** 7-role `scrypt` + HMAC tokens, immutable `audit_logs`, least-privilege PG roles, sliding-window rate limits, strict CSP, `0` CVEs, `0` Bandit findings, `docs/SBOM.json`.
- [x] **Honest Telemetry & GNSS Labeling:** Browser fixes labeled `browser_geolocation`; fleet simulation explicitly tagged `simulated: true`; physical Android GNSS device test explicitly marked **`BLOCKED`**.
- [x] **Release Packaging Clean:** Packaged without `.venv`, `node_modules`, raw GB caches (`data/raw/*.osm.pbf`, `data/dem/*.tif`), secrets, or temporary containers.
