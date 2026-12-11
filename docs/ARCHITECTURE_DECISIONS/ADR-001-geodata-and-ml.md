# ADR-001: Full 8-State NER OSM/DEM Extraction & Real COOLR+ERA5 Hazard Modeling

- **Status:** Accepted & Implemented (Phases 1–2)
- **Context:** The original baseline covered only a central NER bounding box (`90.9..94.65E, 23.2..26.65N`) excluding Sikkim, Arunachal Pradesh (Itanagar), Upper Assam (Dibrugarh), and Tripura (Agartala), and trained its XGBoost classifier on synthetic random gamma-distributed data (`synthetic_history`).
- **Decisions:**
  1. Extract road topology from Geofabrik `north-eastern-zone-latest.osm.pbf` combined with the North Bengal NH-10/NH-27 connector (`88.20..89.90E, 26.20..27.15N`) from `eastern-zone-latest.osm.pbf`, verified to connect Gangtok/Sikkim continuously into Guwahati (`71,129` directed edges across `123` districts).
  2. Use free unauthenticated AWS Open Data **Copernicus DEM GLO-30** (`30m` Cloud-Optimized GeoTIFFs) for edge slope, elevation, and local relief, leaving segments with `<80%` DEM coverage unscored (`NULL`) rather than imputing `0`.
  3. Train the landslide hazard scorer exclusively on `467` verified NER NASA COOLR events paired with `1:4` spatiotemporally buffered (`>=30 km` or `>14 days`) OSM road background samples (`2,335` rows) and Open-Meteo ERA5 daily archive precipitation (`119` grid cells), selecting balanced `RandomForestClassifier` with 5-fold Platt calibration (`ROC-AUC 0.9395`, `PR-AUC 0.8901` on `>=2016` chronological holdout; `0.9020` mean `8-state GroupKFold` ROC-AUC).
