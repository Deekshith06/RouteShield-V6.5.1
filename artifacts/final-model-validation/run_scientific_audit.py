"""Independent Scientific Adversarial Audit of RouteShield NER Hazard Model (Section 5)."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np
from pyproj import Geod
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import GroupKFold
from xgboost import XGBClassifier

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from ner import hazard_training as ht_mod  # noqa: E402
from ner.config import DATA  # noqa: E402
from ner.datasets import load_ner_state_polygons, parse_coolr_csv  # noqa: E402
from ner.hazard_training import (  # noqa: E402
    GRID_DEG,
    build_real_training_corpus,
    compute_metrics,
)

# Force zero external HTTP calls during audit by checking cached ERA5 keys cleanly
_ORIG_BUILD = ht_mod.build_real_training_corpus
from ner.ml_hazard_model import flood_hazard_from_discharge, load_model_with_digest, score_9features  # noqa: E402
from ner.regions import NER_FULL_BOUNDS, NER_STATES  # noqa: E402

GEOD = Geod(ellps="WGS84")


def deduplicate_events(events, max_km: float = 2.0, max_days: int = 3):
    ordered = sorted(
        events,
        key=lambda e: (e.event_date, e.location_accuracy_m if e.location_accuracy_m is not None else 1e9, e.event_id),
    )
    kept = []
    for ev in ordered:
        dup = False
        for k in kept:
            if abs((ev.event_date - k.event_date).days) <= max_days:
                dist_m = GEOD.inv(ev.lon, ev.lat, k.lon, k.lat)[2]
                if dist_m <= max_km * 1000.0:
                    dup = True
                    break
        if not dup:
            kept.append(ev)
    return kept


def fast_metrics(y_true: np.ndarray, probs: np.ndarray, threshold: float = 0.5) -> dict:
    preds = (probs >= threshold).astype(int)
    bins = np.linspace(0.0, 1.0, 11)
    ece = 0.0
    for i in range(10):
        m = (probs >= bins[i]) & (probs < bins[i + 1] if i < 9 else probs <= 1.0)
        if m.any():
            ece += (m.sum() / len(probs)) * abs(y_true[m].mean() - probs[m].mean())
    fn = int(((y_true == 1) & (preds == 0)).sum())
    tp = int(((y_true == 1) & (preds == 1)).sum())
    return {
        "n": int(len(y_true)),
        "positives": int(y_true.sum()),
        "precision": round(float(precision_score(y_true, preds, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, preds, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, preds, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, probs)), 4) if len(np.unique(y_true)) == 2 else None,
        "pr_auc": round(float(average_precision_score(y_true, probs)), 4) if y_true.sum() > 0 else None,
        "brier": round(float(brier_score_loss(y_true, probs)), 4),
        "ece": round(float(ece), 4),
        "fnr": round(float(fn / max(1, fn + tp)), 4),
    }


def spatial_block_id(lon: float, lat: float, block_deg: float = 0.5) -> str:
    return f"{int(math.floor(lon / block_deg))}:{int(math.floor(lat / block_deg))}"


def run_cv_oof(x: np.ndarray, y: np.ndarray, groups: np.ndarray, make_fn):
    probs = np.zeros(len(y), dtype=float)
    uniq = np.unique(groups)
    gkf = GroupKFold(n_splits=min(5, len(uniq)))
    for tr, va in gkf.split(x, y, groups=groups):
        clf = make_fn(y[tr])
        clf.fit(x[tr], y[tr])
        probs[va] = clf.predict_proba(x[va])[:, 1]
    return probs


def build_strict_subset(pos_rows, bg_rows, all_ev_coords: np.ndarray, *, keep_event_ids: set[str], ratio: int, min_spatial_km: float = 10.0, seed: int = 42):
    kept_pos = [r for r in pos_rows if r.sample_id in keep_event_ids]
    safe_bg = []
    for r in bg_rows:
        near = np.where((np.abs(all_ev_coords[:, 0] - r.lon) < 0.15) & (np.abs(all_ev_coords[:, 1] - r.lat) < 0.15))[0]
        too_close = any(
            GEOD.inv(r.lon, r.lat, float(all_ev_coords[idx, 0]), float(all_ev_coords[idx, 1]))[2] < min_spatial_km * 1000.0
            for idx in near
        )
        if not too_close:
            safe_bg.append(r)
    rng = np.random.default_rng(seed)
    take = min(len(safe_bg), len(kept_pos) * ratio)
    chosen_idx = rng.choice(len(safe_bg), size=take, replace=False)
    return kept_pos + [safe_bg[int(i)] for i in chosen_idx]


def to_arrays(rows):
    return (
        np.asarray([s.features for s in rows], dtype=float),
        np.asarray([s.label for s in rows], dtype=int),
        np.asarray([s.year for s in rows], dtype=int),
        np.asarray([s.state_name for s in rows]),
        np.asarray([s.accuracy_m if s.accuracy_m is not None else 99_999.0 for s in rows], dtype=float),
        np.asarray([spatial_block_id(s.lon, s.lat, 0.5) for s in rows]),
    )


def main() -> None:
    coolr_path = DATA / "raw" / "nasa_glc_coolr.csv"
    mids_path = DATA / "raw" / "ner_road_midpoints.json"
    era5_path = DATA / "raw" / "era5_ner_2007_2017.json"

    era5_cells = json.loads(era5_path.read_text(encoding="utf-8"))
    cached_keys = set(era5_cells.keys())

    state_geoms = load_ner_state_polygons(DATA / "raw" / "india-adm1.geojson", NER_STATES)
    events, _ = parse_coolr_csv(coolr_path, state_geometries=state_geoms, bounds=NER_FULL_BOUNDS)
    dedup_events = deduplicate_events(events, max_km=2.0, max_days=3)
    dedup_ids = {e.event_id for e in dedup_events}
    all_ev_coords = np.asarray([[e.lon, e.lat] for e in events], dtype=float)

    raw_mids = json.loads(mids_path.read_text(encoding="utf-8"))
    # Use ONLY cached ERA5 grid keys (`lat,lon` or `lon,lat` depending on serializer; check exact coordinate formatter)
    import httpx as _httpx

    def _forbid_network(*args, **kwargs):  # pragma: no cover
        raise RuntimeError("External HTTP forbidden in offline scientific audit")

    _httpx.Client.get = _forbid_network  # type: ignore[method-assign]
    road_points_all = [(float(r[0]), float(r[1]), str(r[2])) for r in raw_mids]
    road_points_cached = [
        pt for pt in road_points_all
        if f"{round(round(pt[0] / GRID_DEG) * GRID_DEG, 4):.2f},{round(round(pt[1] / GRID_DEG) * GRID_DEG, 4):.2f}" in cached_keys
        or f"{round(round(pt[1] / GRID_DEG) * GRID_DEG, 4):.2f},{round(round(pt[0] / GRID_DEG) * GRID_DEG, 4):.2f}" in cached_keys
    ]

    # Exact baseline 1:4 corpus + expanded 1:12 cached pool (zero external network fetches)
    samples_1to4, _ = build_real_training_corpus(road_points_all, bg_ratio=4, seed=42)
    samples_pool, _ = build_real_training_corpus(road_points_cached, bg_ratio=12, seed=99)
    pos_pool = [s for s in samples_pool if s.label == 1]
    bg_pool = [s for s in samples_pool if s.label == 0]

    x, y, years, states, accs, blocks = to_arrays(samples_1to4)
    tr = years <= 2015
    te = years >= 2016

    specs = {
        "rf_balanced_uncal": lambda yt: RandomForestClassifier(
            n_estimators=160, max_depth=14, min_samples_leaf=3, class_weight="balanced_subsample", random_state=42, n_jobs=-1
        ),
        "rf_balanced_platt": lambda yt: CalibratedClassifierCV(
            RandomForestClassifier(
                n_estimators=160, max_depth=14, min_samples_leaf=3, class_weight="balanced_subsample", random_state=42, n_jobs=-1
            ),
            method="sigmoid",
            cv=3,
        ),
        "rf_natural_uncal": lambda yt: RandomForestClassifier(
            n_estimators=160, max_depth=14, min_samples_leaf=3, class_weight=None, random_state=42, n_jobs=-1
        ),
        "rf_natural_platt": lambda yt: CalibratedClassifierCV(
            RandomForestClassifier(
                n_estimators=160, max_depth=14, min_samples_leaf=3, class_weight=None, random_state=42, n_jobs=-1
            ),
            method="sigmoid",
            cv=3,
        ),
        "rf_natural_isotonic": lambda yt: CalibratedClassifierCV(
            RandomForestClassifier(
                n_estimators=160, max_depth=14, min_samples_leaf=3, class_weight=None, random_state=42, n_jobs=-1
            ),
            method="isotonic",
            cv=3,
        ),
        "xgb_natural_platt": lambda yt: CalibratedClassifierCV(
            XGBClassifier(
                n_estimators=160, max_depth=4, learning_rate=0.05, subsample=0.85, colsample_bytree=0.85,
                eval_metric="logloss", random_state=42, n_jobs=-1,
            ),
            method="sigmoid",
            cv=3,
        ),
        "hgb_natural_platt": lambda yt: CalibratedClassifierCV(
            HistGradientBoostingClassifier(max_depth=5, learning_rate=0.05, max_iter=160, random_state=42),
            method="sigmoid",
            cv=3,
        ),
    }

    variants = {}
    for name, fn in specs.items():
        clf = fn(y[tr])
        clf.fit(x[tr], y[tr])
        p_te = clf.predict_proba(x[te])[:, 1]
        p_state = run_cv_oof(x, y, states, fn)
        p_block = run_cv_oof(x, y, blocks, fn)
        variants[name] = {
            "chronological": fast_metrics(y[te], p_te),
            "chronological_thr_0.35": fast_metrics(y[te], p_te, threshold=0.35),
            "state_group_cv": fast_metrics(y, p_state),
            "spatial_0.5deg_block_cv": fast_metrics(y, p_block),
        }

    # Strict deduplicated + >=10km spatial exclusion across 1:4 and 1:10
    ratio_results = {}
    for ratio in (4, 10):
        sub = build_strict_subset(pos_pool, bg_pool, all_ev_coords, keep_event_ids=dedup_ids, ratio=ratio, min_spatial_km=10.0)
        xd, yd, yd_yr, _yd_st, _acc, blkd = to_arrays(sub)
        trd = yd_yr <= 2015
        ted = yd_yr >= 2016
        res_ratio = {
            "n": int(len(yd)),
            "positives": int(yd.sum()),
            "test_n": int(ted.sum()),
            "test_pos": int(yd[ted].sum()),
        }
        for cname in ("rf_balanced_uncal", "rf_balanced_platt", "rf_natural_platt", "rf_natural_isotonic"):
            clf = specs[cname](yd[trd])
            clf.fit(xd[trd], yd[trd])
            p_ted = clf.predict_proba(xd[ted])[:, 1]
            p_blkd = run_cv_oof(xd, yd, blkd, specs[cname])
            res_ratio[cname] = {
                "chronological": fast_metrics(yd[ted], p_ted),
                "spatial_0.5deg_block_cv": fast_metrics(yd, p_blkd),
            }
        ratio_results[f"1:{ratio}_strict_dedup"] = res_ratio

    # Bootstrap CI accuracy stratification on current model
    clf_curr = specs["rf_balanced_platt"](y[tr])
    clf_curr.fit(x[tr], y[tr])
    p_curr_te = clf_curr.predict_proba(x[te])[:, 1]
    acc_te = accs[te]
    hi_mask = (y[te] == 0) | (acc_te <= 5000.0)
    lo_mask = (y[te] == 0) | (acc_te > 5000.0)

    prod_model, prod_digest = load_model_with_digest()
    s_nan = score_9features(
        prod_model,
        np.array([np.nan, 25.0, 45.0, 5.0]),
        np.array([500.0, np.nan, 1800.0, 200.0]),
        np.array([80.0, 80.0, 250.0, 0.0]),
        np.array([120.0, 120.0, 400.0, 0.0]),
        np.array([200.0, 200.0, 700.0, 0.0]),
        np.array([0.8, 0.8, 1.0, 0.1]),
    )
    flood_check = {
        "q0_low_rain5_elev400": float(flood_hazard_from_discharge(0.5, 5.0, 400.0)),
        "q50_rain80_elev120": float(flood_hazard_from_discharge(50.0, 80.0, 120.0)),
        "q500_rain150_elev80": float(flood_hazard_from_discharge(500.0, 150.0, 80.0)),
        "q_none_rain80_elev120": flood_hazard_from_discharge(None, 80.0, 120.0),
    }

    report = {
        "raw_coolr_kept": len(events),
        "dedup_coolr_2km_3d_kept": len(dedup_events),
        "cluster_duplicates_found": len(events) - len(dedup_events),
        "cached_road_points": len(road_points_cached),
        "prod_model_digest": prod_digest,
        "calibration_and_model_comparison_raw_1to4": variants,
        "strict_dedup_spatial_excl_and_ratio_sensitivity": ratio_results,
        "accuracy_stratified_chronological_rf_balanced_platt": {
            "high_accuracy_pos_le5km": compute_metrics(y[te][hi_mask], p_curr_te[hi_mask]),
            "coarse_accuracy_pos_gt5km": compute_metrics(y[te][lo_mask], p_curr_te[lo_mask]),
        },
        "inference_safety_checks": {
            "scores_nan_slope_nan_elev_extreme_dry": [None if not np.isfinite(v) else round(float(v), 4) for v in s_nan],
            "nan_preserved_for_missing_terrain": bool(np.isnan(s_nan[0]) and np.isnan(s_nan[1])),
            "extreme_monsoon_bounded": bool(0.0 <= s_nan[2] <= 1.0 and 0.0 <= s_nan[3] <= 1.0 and s_nan[2] > s_nan[3]),
            "glofas_flood_formula_checks": flood_check,
        },
    }
    out_path = ROOT / "artifacts" / "final-model-validation" / "scientific_audit_results.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2)[:4000])


if __name__ == "__main__":
    main()
