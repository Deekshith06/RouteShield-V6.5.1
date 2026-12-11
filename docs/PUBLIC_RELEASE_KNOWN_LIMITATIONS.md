# RouteShield NER — Known Limitations & Scope Boundaries (Public Release)

1. **Research/Demo Qualification Boundary (Not Certified Emergency Dispatch):**
   Calibrated Random Forest landslide hazard probabilities (`ROC-AUC 0.9395`, `PR-AUC 0.8901`) reflect relative susceptibility on a 1:4 presence/background historical sample (`NASA COOLR 2007-2017` + `ERA5`), not physical factor-of-safety slope engineering or certified road-safety authority decisions.
2. **Physical Android GNSS Hardware Reception (`BLOCKED`):**
   `android-gnss-companion` compiles to an installable APK and passes JVM unit tests (`TelemetryPacketValidatorTest`), while actual RF reception of GPS/NavIC/GLONASS satellites via `GnssStatus` remains `BLOCKED` in headless CI without physical device attachment.
3. **Prospective Field & Highway Survey (`BLOCKED`):**
   Multi-day prospective NER highway validation, tunnel GNSS loss trials, and physical field photo/incident latency benchmarks require post-release field trials (`docs/REAL_WORLD_TEST_PROTOCOL.md`).
4. **Open-Meteo Free Tier Commercial Restriction:**
   Default forecast and GloFAS endpoints target Open-Meteo's free tier (`CC BY 4.0` data, non-commercial use <= 10,000 calls/day). Commercial deployments must subscribe to an Open-Meteo commercial plan or configure a commercial provider.
5. **External Security Scanners & Secondary Browser Engines:**
   `trivy`, `gitleaks`, `semgrep`, and Playwright Firefox/WebKit engines were not installed on the local release host; automated E2E/a11y checks ran on headless Chromium (`axe-core`) and security scans ran via `ruff`, `bandit`, `pip-audit`, `npm audit`, and live HTTP probes.
6. **Clean-Room Zip Terrain / PBF Cache Exclusion:**
   To keep the distributable clean-room archive shareable (~35–45 MB rather than >1 GB), oversized raw Geofabrik `.osm.pbf` (~358 MB) and 44 Copernicus DEM GeoTIFFs are regenerated on demand by `backend/ner/ingest_ner_geodata.py --region ner-all --export-midpoints`. Pre-trained models (`hazard_bundle.skops`, `hazard_bundle.joblib`, `hazard.ubj`, `hazard_manifest.json`) ARE bundled cleanly for immediate verification.
