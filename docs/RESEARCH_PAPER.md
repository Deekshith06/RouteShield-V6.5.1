# RouteShield NER: Disaster-Resilient Multi-Mode Logistics Intelligence and Offline Field Navigation for Northeast India

## Abstract

Mountainous highway networks across the eight North Eastern Region (NER) states of India—Arunachal Pradesh, Assam, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim, and Tripura—suffer recurrent monsoon-triggered landslides, flash floods, and cellular blackouts that sever essential commodity supply chains. We present **RouteShield NER**, a pure-software, open-data geospatial intelligence and offline-first navigation platform. The system constructs a verified `71,129`-edge directed road graph across all eight states (explicitly bridged through the North Bengal NH-10/NH-27 Siliguri–Alipurduar corridor to connect Sikkim to Assam), enriched with `30 m` Copernicus DEM GLO-30 slope/relief rasters and live Open-Meteo precipitation and GloFAS river discharge streams. A balanced Random Forest hazard model trained exclusively on `467` NASA Global Landslide Catalog (COOLR) events in NER and `1,868` spatiotemporally buffered (`>=30 km` or `>14 days`) OSM road background observations with Open-Meteo ERA5 precipitation achieves `0.9395` calibrated chronological ROC-AUC (`0.8901` PR-AUC) on post-2015 holdout events, outperforming a physical rainfall-slope threshold baseline (`0.8930` ROC-AUC, `0.7915` PR-AUC). A state-aware multi-mode A* router (enforcing vehicle weight/height limits and OSM turn restrictions) computes hazard-informed detours with `123.33 ms` median latency (`448.42 ms` p95 across all eight state-capital corridors) on the server, paired with a checksum-verified IndexedDB/Web-Worker offline A* engine, turn-by-turn guidance, HMM road map-matching, bounded dead reckoning, and RBAC-protected governance workflows.

## 1. Introduction & Sustainable Development Alignment

Northeast India's supply corridors depend on steep single-carriageway mountain highways (such as NH-10 to Gangtok, NH-27/NH-37/NH-6 across Assam–Meghalaya, and NH-2/NH-37 into Manipur and Nagaland) where extreme monsoon rainfall regularly destabilizes cut slopes and bridges. RouteShield NER directly supports:
- **SDG 9 (Industry, Innovation and Infrastructure):** Resilient infrastructure intelligence across `123` districts without proprietary hardware.
- **SDG 11 (Sustainable Cities and Communities):** Sustained emergency accessibility tracking and citizen-verified road closure reporting.
- **SDG 13 (Climate Action):** Real-time integration of antecedent rainfall saturation and GloFAS river discharge into climate-adaptive routing.
- **SDG 3 (Good Health and Well-being):** Emergency and essential-commodity corridor triage prioritizing `Medical`, `Fuel`, and `Food Grains` movement.

RouteShield NER interprets "hazard-safe detours" strictly as risk-informed, passable route alternatives based on available evidence rather than physical safety guarantees.

## 2. Geospatial Data Engineering

During Phase 1 topology auditing, extracting Geofabrik `north-eastern-zone-latest.osm.pbf` alone left Sikkim's capital Gangtok topologically disconnected from Guwahati (`0` vs `9` strongly connected components) because NH-10 and NH-27 traverse northern West Bengal (`88.20–89.90°E, 26.20–27.15°N`). Merging the bounded North Bengal corridor from `eastern-zone-latest.osm.pbf` resolved connectivity across all eight state capitals (`71,129` directed edges, `9` turn restrictions, `2,024` hospitals, fuel stations, depots, and transport nodes). Terrain elevation, slope, and local relief are extracted from unauthenticated AWS Open Data Copernicus DEM GLO-30 (`71,119/71,129` edges scored; edges with `<80%` tile coverage remain explicitly `NULL` rather than zero-imputed).

## 3. Scientifically Validated Hazard Prediction

To avoid synthetic data circularity, we constructed a real historical corpus spanning `2007-04-11` to `2017-07-12`: `467` NASA COOLR landslide records inside NER paired `1:4` with `1,868` road midpoints sampled outside `30 km` OR `14 days` of any event, joined to DEM terrain metrics and `119` Open-Meteo ERA5 `0.5°` grid histories (`9` features total: `slope_deg`, `elevation_m`, `local_relief_m`, `rainfall_24h`, `rainfall_72h`, `rainfall_7d`, `soil_saturation_index`, `monsoon_sin`, `monsoon_cos`). Evaluation used strict chronological holdout (`<=2015` train `n=1,918` vs `>=2016` test `n=417`) and 8-fold state-grouped cross-validation (`GroupKFold`):

- **Chronological Holdout (`>=2016`):** Balanced Random Forest achieved `0.9382` uncalibrated ROC-AUC (`0.8881` PR-AUC, `0.0865` Brier, `0.8352` F1) and `0.9395` calibrated ROC-AUC (`0.8901` PR-AUC, 95% CI `[0.8354, 0.9346]`), outperforming Logistic Regression (`0.9224` ROC-AUC), HistGradientBoosting (`0.9207`), XGBoost (`0.9281`), and the rainfall-slope baseline (`0.8930` ROC-AUC, `0.3580` F1).
- **8-State Spatial GroupKFold:** Random Forest attained `0.9020` mean ROC-AUC (`0.6593` PR-AUC, `0.1073` Brier).
- **Feature Importance & Subgroups:** Top permutation PR-AUC drivers were `local_relief_m` (`0.1208`), `rainfall_7d` (`0.0845`), `rainfall_72h` (`0.0362`), and `soil_saturation_index` (`0.0338`). Monsoon JJAS sensitivity remained strong (`0.9422` PR-AUC), while dry-season non-monsoon failures had higher false-negative rates (`0.8235`) where rainfall signals are absent.

## 4. Multi-Mode Routing & Offline PWA Navigation Architecture

The routing engine supports six modes (`fastest`, `shortest`, `risk_weighted`, `essential_commodity`, `emergency`, `vehicle_restricted`) verified against an independent Dijkstra differential oracle and Hypothesis property-based fuzzing. Regional topology packs exported from `/api/v1/offline-graph` carry canonical SHA-256 checksums validated in IndexedDB prior to atomic activation in a Web Worker running identical admissible A* logic. Field localization honestly distinguishes W3C `browser_geolocation` from hardware GNSS, applies Viterbi/HMM road map-matching, and constrains dead reckoning along connected edges with a hard `60 s` / `200 m` safety cap.

## 5. Limitations & Honest Disclosure

1. **Presence-only inventory bias:** NASA COOLR under-reports remote mountain slopes relative to populated highways; background points represent unreported road-days rather than confirmed stable slopes.
2. **Coarse precipitation resolution:** `0.25°`–`0.5°` reanalysis smooths localized orographic cloudbursts.
3. **Simulation vs hardware:** Convoy streams are explicitly flagged `simulated: true` unless ingested via signed `live-device` telemetry packets; physical Android GNSS reception could not be field-tested without an attached physical device (`BLOCKED`).

## 6. Conclusion

RouteShield NER advances an initial corridor prototype to a verified 8-state disaster-resilient logistics and offline navigation software system grounded in open Earth observation data, sound validation hygiene, least-privilege RBAC security, and reproducible engineering evidence.
