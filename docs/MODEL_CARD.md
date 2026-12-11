# Model Card: RouteShield NER Landslide Hazard & Flood Exposure Model

## 1. Model Overview

- **Model artifact:** `data/hazard_bundle.joblib` (SHA-256: `9e2ee1d916e705ec94b307d9eb796d0b610106aae1d4eb2ada7005c118b176c9`), companion 3-feature fallback `data/hazard.ubj` (SHA-256: `3d3da8016bdf368d976bb79def1665d2b64bb30f353aadae0cf47ee0e4902a1c`).
- **Selected classifier:** Balanced `RandomForestClassifier` wrapped with 5-fold sigmoid (Platt) probability calibration (`CalibratedHazardModel` in [`ml_hazard_model.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/ml_hazard_model.py)).
- **Task:** Relative landslide susceptibility/hazard scoring `[0, 1]` along OpenStreetMap road segments across all eight North Eastern Region states (plus the North Bengal corridor linking Sikkim), paired separately with GloFAS flood-exposure scoring via [`flood_hazard_from_discharge`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/ml_hazard_model.py).

## 2. Training Data & Leakage Controls

- **Positives (`n = 467`):** Real historical landslides extracted from **NASA Global Landslide Catalog / COOLR** (`data/raw/nasa_glc_coolr.csv`, SHA-256 verified) filtered strictly to the NER study bounds (`2007-04-11` to `2017-07-12`; `239` events with recorded location accuracy `<= 5 km`).
- **Background samples (`n = 1,868`, 1:4 ratio):** Real OSM road-segment midpoints sampled with a strict **spatiotemporal exclusion buffer**: every background observation is at least `>= 30 km` spatially **OR** `> 14 days` temporally separated from every recorded COOLR landslide event.
- **Features (9 physical/meteorological features, zero target leakage):**
  1. `slope_deg` (30m Copernicus DEM GLO-30)
  2. `elevation_m` (30m Copernicus DEM GLO-30)
  3. `local_relief_m` (30m Copernicus DEM local elevation range)
  4. `rainfall_24h` (Open-Meteo ERA5 daily precipitation on event date)
  5. `rainfall_72h` (3-day antecedent ERA5 cumulative rainfall)
  6. `rainfall_7d` (7-day antecedent ERA5 cumulative rainfall)
  7. `soil_saturation_index` (exponentially decayed antecedent precipitation index)
  8. `monsoon_sin` (`sin(2*pi*month/12)`)
  9. `monsoon_cos` (`cos(2*pi*month/12)`)

## 3. Validation Protocol & Benchmark Results

All results below are from [`evaluation_report.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/model-evaluation/evaluation_report.json) across `2,335` samples (`1,918` chronological train `<=2015`, `417` chronological holdout `>=2016`, plus 8-fold state-grouped spatial CV).

### Chronological Holdout (`>= 2016`, `n = 417`, `130` positives)

| Model | ROC-AUC | PR-AUC | Brier | ECE | F1 | FNR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Rainfall Threshold Baseline | 0.8930 | 0.7915 | 0.1998 | 0.2070 | 0.3580 | 0.7769 |
| Logistic Regression | 0.9224 | 0.8583 | 0.1091 | 0.0768 | 0.7789 | 0.1462 |
| **Random Forest (uncalibrated)** | **0.9382** | **0.8881** | **0.0865** | **0.0466** | **0.8352** | **0.1615** |
| HistGradientBoosting | 0.9207 | 0.8582 | 0.0944 | 0.0415 | 0.8162 | 0.1462 |
| XGBoost | 0.9281 | 0.8550 | 0.0890 | 0.0324 | 0.8258 | 0.1615 |
| Selected RF + 5-fold Platt Calibration | 0.9395 | 0.8901 | 0.1021 | 0.0899 | 0.7313 | 0.3615 |

*(95% bootstrap CI on calibrated holdout: ROC-AUC `[0.9108, 0.9630]`, PR-AUC `[0.8354, 0.9346]`.)*

### Spatial 8-State GroupKFold (`n = 2,335`, `467` positives)

| Model | ROC-AUC | PR-AUC | Brier | F1 |
| --- | ---: | ---: | ---: | ---: |
| Rainfall Threshold Baseline | 0.8745 | 0.6252 | 0.1407 | 0.2892 |
| Logistic Regression | 0.8944 | 0.6649 | 0.1359 | 0.6395 |
| **Random Forest** | **0.9020** | **0.6593** | **0.1073** | **0.6899** |
| HistGradientBoosting | 0.8929 | 0.6288 | 0.1156 | 0.6734 |
| XGBoost | 0.8955 | 0.6239 | 0.1116 | 0.6805 |

### Subgroup & Feature Permutation Importance

- **Top features (mean PR-AUC drop, 15 repeats):** `local_relief_m` (`0.1208`), `rainfall_7d` (`0.0845`), `rainfall_72h` (`0.0362`), `soil_saturation_index` (`0.0338`), `elevation_m` (`0.0328`), `monsoon_sin` (`0.0260`), `slope_deg` (`0.0192`).
- **Seasonal subgroups:** Monsoon JJAS (`n=175`: ROC-AUC `0.9399`, PR-AUC `0.9422`, FNR `0.1979`) vs Non-Monsoon (`n=242`: ROC-AUC `0.8891`, PR-AUC `0.6264`, FNR `0.8235` — reflecting dry-season / non-precipitation triggers where rainfall features provide less signal).
- **State subgroups (`n >= 10` on holdout):** Mizoram (`0.9815` AUC), Manipur (`0.9583`), Nagaland (`0.9348`), Assam (`0.9133`), Sikkim (`0.8844`), Arunachal Pradesh (`0.8835`), Meghalaya (`0.8714`).

## 4. Scientific Limitations & Ethical Use

1. **Presence-only catalog bias:** NASA COOLR reflects reported/mapped landslides (often biased near highways and settlements); unreported background days are not guaranteed landslide-free.
2. **Coarse precipitation scale:** ERA5 (`~0.25 deg`) smooths intense localized cloudbursts inside steep NER valleys.
3. **Decision-support only:** Outputs indicate relative risk given available data, not an engineering stability guarantee. Road segments lacking valid terrain (`terrain_coverage < 0.80`) or weather remain explicitly unscored (`NULL` -> weighted cautiously during routing).
