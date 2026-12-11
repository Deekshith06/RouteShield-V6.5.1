# RouteShield NER — Independent Scientific & ML Validation Report

**Audit Artifacts:** [`scientific_audit_results.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/final-model-validation/scientific_audit_results.json), [`evaluation_report.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/model-evaluation/evaluation_report.json)  
**Production Bundle:** `data/hazard_bundle.joblib` (SHA-256 `9e2ee1d916e705ec94b307d9eb796d0b610106aae1d4eb2ada7005c118b176c9`)

## 1. Independent Corpus & Leakage Investigation

Previous Phase 2 reporting evaluated `467` NASA COOLR events (`2007–2017`) paired with `1,868` buffered road background observations (`1:4` ratio, `>= 30 km` spatial OR `> 14 days` temporal separation). Our adversarial audit challenged this methodology across four dimensions:

1. **Spatiotemporal Cluster Deduplication (`<= 2 km`, `<= 3 days`):** Found `14` close cluster pairs (reducing `467 -> 453` distinct physical failure clusters).
2. **Strict Spatial Location Exclusion (`>= 10 km` across all dates):** Excluded all background midpoints ever located within `10 km` of *any* historical COOLR landslide, testing whether models memorize terrain coordinates rather than physical rainfall-terrain interactions.
3. **`0.5° × 0.5°` Spatial Grid Block Cross-Validation vs State GroupKFold:** Tested sub-state geographic generalization across `~55 km` spatial blocks alongside 8-state GroupKFold.
4. **Background Ratio Sensitivity (`1:4` vs `1:10`):** Measured discrimination and calibration sensitivity as class prevalence shifts toward rarer background exposure.

## 2. Benchmark Findings

### A. Calibration & Model Family Stress Test (`1:4` Corpus)

| Variant | Chrono ROC-AUC | Chrono PR-AUC | Chrono Brier | Chrono ECE | Chrono F1 (`0.50`) | Chrono FNR (`0.50`) | Chrono FNR (`0.35`) | `0.5°` Spatial Block ROC-AUC |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `rf_balanced_uncal` | 0.9361 | 0.8707 | **0.0919** | **0.0551** | **0.7787** | **0.2692** | **0.1385** | 0.9065 |
| `rf_balanced_platt` (prod architecture) | 0.9368 | 0.8747 | 0.1096 | 0.0991 | 0.7064 | 0.4077 | 0.2615 | 0.9049 |
| `rf_natural_uncal` | 0.9361 | **0.8802** | 0.1076 | 0.0960 | 0.6762 | 0.4538 | 0.2000 | **0.9076** |
| `rf_natural_platt` | **0.9380** | 0.8788 | 0.1109 | 0.0995 | 0.6732 | 0.4692 | 0.2462 | 0.9056 |
| `rf_natural_isotonic` | 0.9368 | 0.8738 | 0.1080 | 0.0962 | 0.7042 | 0.4231 | 0.2000 | 0.9062 (`ECE=0.0183`) |
| `xgb_natural_platt` | 0.9292 | 0.8608 | 0.1243 | 0.1083 | 0.6200 | 0.5231 | 0.3615 | 0.8936 |
| `hgb_natural_platt` | 0.9238 | 0.8625 | 0.1161 | 0.1013 | 0.6100 | 0.5308 | 0.2462 | 0.8974 (`ECE=0.0156`) |

**Key Audit Finding on Calibration:** While `evaluation_report.json` (`hazard_bundle.joblib`, 400 trees, `cv=5`) achieves `0.9395` chronological ROC-AUC and `0.8901` PR-AUC, wrapping `class_weight="balanced_subsample"` inside 5-fold sigmoid Platt scaling **degraded Brier (`0.0865 -> 0.1021`), ECE (`0.0466 -> 0.0899`), and `0.50`-threshold FNR (`0.1615 -> 0.3615`)** on the holdout compared to uncalibrated RF (`0.8352` F1) because class-weighted tree probabilities were compressed downward near `0.50`. Note that routing uses continuous squared scores (`alpha * r^2`), which depends on ranking (`ROC-AUC`/`PR-AUC`), whereas the `RISK_ALERT = 0.70` display threshold is conservative and misses some moderate monsoon events under `rf_balanced_platt`.

### B. Strictly Deduplicated & Spatially Separated Sensitivity (`1:4` vs `1:10`)

| Corpus | Model | Chrono ROC-AUC | Chrono PR-AUC | Chrono Brier | `0.5°` Block ROC-AUC | `0.5°` Block ECE |
|---|---|---:|---:|---:|---:|---:|
| `1:4` strict (`>=10 km`, 453 pos) | `rf_balanced_uncal` | 0.9538 | **0.9016** | **0.0684** | 0.9245 | 0.0450 |
| `1:4` strict (`>=10 km`, 453 pos) | `rf_natural_isotonic` | **0.9566** | 0.8921 | 0.0716 | **0.9279** | 0.0255 |
| `1:10` strict (`>=10 km`, 453 pos) | `rf_balanced_platt` | **0.9594** | **0.8426** | 0.0602 | 0.9269 | 0.0178 |
| `1:10` strict (`>=10 km`, 453 pos) | `rf_natural_isotonic` | 0.9545 | 0.8192 | **0.0598** | **0.9343** | **0.0093** |

Performance remains high (`ROC-AUC 0.9245–0.9343` under `0.5°` spatial block CV with strict `10 km` exclusion), confirming generalization relies on terrain relief and antecedent precipitation rather than coordinate leakage.

### C. Positional Accuracy Stratification (`rf_balanced_platt`)
- **High-accuracy COOLR (`<= 5 km`, `91` holdout positives):** `ROC-AUC = 0.9312`, `PR-AUC = 0.8289`, `Brier = 0.0902`.
- **Coarse-accuracy COOLR (`> 5 km`, `39` holdout positives):** `ROC-AUC = 0.9499`, `PR-AUC = 0.7447`, `Brier = 0.0552`.

### D. Inference Safety & GloFAS Flood Checks (Post-Fix)
- Fixed **DEFECT-09** in [`ml_hazard_model.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/ml_hazard_model.py): `score_9features` now preserves `NaN` whenever `slope_deg` OR `elevation_m` OR meteorological inputs are non-finite.
- Verified `flood_hazard_from_discharge(discharge_m3s, rain_24h, elevation_m)` strictly orders flood exposure (`0.5 m3/s @ 5mm, 400m` < `50 m3/s @ 80mm, 120m` < `500 m3/s @ 150mm, 80m`), returning `None` when discharge is unavailable.
- **Caveat:** `flood_hazard_from_discharge` is a heuristic hydrological normalization index, not empirically calibrated against Central Water Commission river-gauge stage hydrographs. Non-monsoon holdout landslide recall (`0.1765` at `0.5` threshold) remains weak due to dry-season / non-rainfall triggers (`earthquake`, road construction).
