"""Scientifically validated landslide hazard training on NASA COOLR, Copernicus DEM GLO-30, and Open-Meteo ERA5."""

from __future__ import annotations

import json
import logging
import math
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import joblib
import numpy as np
from numpy.typing import NDArray
from pyproj import Geod
from sklearn.base import BaseEstimator, ClassifierMixin
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

from .config import DATA
from .data_files import atomic_data_file
from .datasets import load_ner_state_polygons, parse_coolr_csv, sha256_file
from .dem_providers import load_terrain_tile, prefetch_dem_tiles
from .regions import NER_FULL_BOUNDS, NER_STATES

LOG = logging.getLogger(__name__)
GEOD = Geod(ellps="WGS84")
ARCHIVE_API = "https://archive-api.open-meteo.com/v1/archive"
GRID_DEG = 0.25

REAL_FEATURES: tuple[str, ...] = (
    "slope_deg",
    "elevation_m",
    "local_relief_m",
    "rainfall_24h",
    "rainfall_72h",
    "rainfall_7d",
    "soil_saturation_index",
    "monsoon_sin",
    "monsoon_cos",
)


@dataclass(frozen=True, slots=True)
class SampleRow:
    sample_id: str
    label: int
    lon: float
    lat: float
    date_str: str
    year: int
    month: int
    state_name: str
    accuracy_m: float | None
    features: tuple[float, ...]


class RainfallThresholdBaseline(BaseEstimator, ClassifierMixin):
    """Physically motivated antecedent rainfall + terrain slope threshold baseline."""

    classes_ = np.array([0, 1])

    def __init__(self, slope_mid: float = 18.0, rain72_mid: float = 65.0) -> None:
        self.slope_mid = slope_mid
        self.rain72_mid = rain72_mid

    def fit(self, x: NDArray[np.float64], y: NDArray[np.int_]) -> RainfallThresholdBaseline:
        self.classes_ = np.unique(y)
        return self

    def predict_proba(self, x: NDArray[np.float64]) -> NDArray[np.float64]:
        slope = np.nan_to_num(x[:, 0], nan=0.0)
        rain72 = np.nan_to_num(x[:, 4], nan=0.0)
        z = -2.2 + 0.08 * (slope - self.slope_mid) + 0.025 * (rain72 - self.rain72_mid)
        p1 = np.clip(1.0 / (1.0 + np.exp(-np.clip(z, -20.0, 20.0))), 1e-4, 1.0 - 1e-4)
        return np.column_stack((1.0 - p1, p1))

    def predict(self, x: NDArray[np.float64]) -> NDArray[np.int_]:
        return (self.predict_proba(x)[:, 1] >= 0.5).astype(int)


def expected_calibration_error(y_true: NDArray[np.int_], probs: NDArray[np.float64], n_bins: int = 10) -> float:
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    if n == 0:
        return 0.0
    for idx in range(n_bins):
        lo, hi = bins[idx], bins[idx + 1]
        mask = (probs >= lo) & (probs <= hi if idx == n_bins - 1 else probs < hi)
        if mask.any():
            ece += (mask.sum() / n) * abs(float(y_true[mask].mean()) - float(probs[mask].mean()))
    return float(ece)


def bootstrap_ci(
    y_true: NDArray[np.int_],
    probs: NDArray[np.float64],
    metric_fn: Any,
    n_boot: int = 400,
    seed: int = 42,
) -> tuple[float, float]:
    rng = np.random.default_rng(seed)
    vals: list[float] = []
    n = len(y_true)
    for _ in range(n_boot):
        idx = rng.integers(0, n, size=n)
        yt = y_true[idx]
        if len(np.unique(yt)) < 2:
            continue
        vals.append(float(metric_fn(yt, probs[idx])))
    if not vals:
        return (float("nan"), float("nan"))
    return (float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5)))


def compute_metrics(y_true: NDArray[np.int_], probs: NDArray[np.float64], threshold: float = 0.5) -> dict[str, Any]:
    preds = (probs >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, preds, labels=[0, 1]).ravel()
    fnr = float(fn / (fn + tp)) if (fn + tp) > 0 else 0.0
    has_both = len(np.unique(y_true)) == 2
    roc = float(roc_auc_score(y_true, probs)) if has_both else float("nan")
    pr = float(average_precision_score(y_true, probs)) if has_both else float("nan")
    return {
        "n": len(y_true),
        "positives": int(y_true.sum()),
        "precision": round(float(precision_score(y_true, preds, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, preds, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, preds, zero_division=0)), 4),
        "roc_auc": round(roc, 4) if math.isfinite(roc) else None,
        "pr_auc": round(pr, 4) if math.isfinite(pr) else None,
        "roc_auc_ci95": [round(v, 4) for v in bootstrap_ci(y_true, probs, roc_auc_score)] if has_both else None,
        "pr_auc_ci95": [round(v, 4) for v in bootstrap_ci(y_true, probs, average_precision_score)] if has_both else None,
        "brier": round(float(brier_score_loss(y_true, probs)), 4),
        "ece": round(expected_calibration_error(y_true, probs), 4),
        "fnr": round(fnr, 4),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
    }


def fetch_era5_daily_history(
    grid_points: list[tuple[float, float]],
    start_date: str = "2007-04-01",
    end_date: str = "2017-07-20",
    cache_path: Path | None = None,
) -> dict[str, dict[str, list[Any]]]:
    """Fetch and cache Open-Meteo ERA5 daily precipitation sums per grid cell with polite rate-limiting."""
    cache: dict[str, dict[str, list[Any]]] = {}
    if cache_path and cache_path.is_file():
        cache = json.loads(cache_path.read_text(encoding="utf-8"))

    missing = [(lon, lat) for lon, lat in grid_points if f"{lon:.2f},{lat:.2f}" not in cache]
    if missing:
        LOG.info("Fetching Open-Meteo ERA5 daily history for %d/%d grid cells", len(missing), len(grid_points))
        with httpx.Client(timeout=45.0) as http:
            for idx in range(0, len(missing), 5):
                batch = missing[idx : idx + 5]
                for attempt in range(5):
                    try:
                        resp = http.get(
                            ARCHIVE_API,
                            params={
                                "latitude": ",".join(str(lat) for _, lat in batch),
                                "longitude": ",".join(str(lon) for lon, _ in batch),
                                "start_date": start_date,
                                "end_date": end_date,
                                "daily": "precipitation_sum",
                                "timezone": "GMT",
                            },
                        )
                        if resp.status_code == 429:
                            retry_after = float(resp.headers.get("Retry-After", "15"))
                            wait_s = min(65.0, max(12.0, retry_after))
                            LOG.info("Open-Meteo 429 rate-limit; sleeping %.1fs", wait_s)
                            time.sleep(wait_s)
                            continue
                        resp.raise_for_status()
                        payload = resp.json()
                        records = payload if isinstance(payload, list) else [payload]
                        for (lon, lat), rec in zip(batch, records, strict=True):
                            daily = rec.get("daily") or {}
                            if daily.get("time") and daily.get("precipitation_sum"):
                                cache[f"{lon:.2f},{lat:.2f}"] = {
                                    "time": daily["time"],
                                    "precip": [0.0 if v is None else float(v) for v in daily["precipitation_sum"]],
                                }
                        if cache_path:
                            cache_path.parent.mkdir(parents=True, exist_ok=True)
                            with atomic_data_file(cache_path) as tmp:
                                tmp.write_text(json.dumps(cache), encoding="utf-8")
                        break
                    except (httpx.HTTPError, ValueError) as exc:
                        if attempt == 4:
                            LOG.warning("ERA5 batch failed (%s)", exc)
                        time.sleep(2.0 * (attempt + 1))
                time.sleep(1.5)
    return cache


def _sample_dem_point(
    lon: float,
    lat: float,
    tile_cache: dict[tuple[int, int], tuple[np.ndarray, np.ndarray, Any]],
) -> tuple[float, float, float]:
    tx, ty = math.floor(lon), math.floor(lat)
    if (tx, ty) not in tile_cache:
        elev, slope, inv, _ = load_terrain_tile(tx, ty, provider="copernicus")
        tile_cache[(tx, ty)] = (elev, slope, inv)
    elev, slope, inv = tile_cache[(tx, ty)]
    col, row = inv * (lon, lat)
    r, c = math.floor(row), math.floor(col)
    if not (0 <= r < elev.shape[0] and 0 <= c < elev.shape[1]):
        return float("nan"), float("nan"), float("nan")
    s_val = float(slope[r, c]) if np.isfinite(slope[r, c]) else float("nan")
    e_val = float(elev[r, c]) if np.isfinite(elev[r, c]) else float("nan")
    r0, r1 = max(0, r - 2), min(elev.shape[0], r + 3)
    c0, c1 = max(0, c - 2), min(elev.shape[1], c + 3)
    patch = elev[r0:r1, c0:c1]
    finite_patch = patch[np.isfinite(patch)]
    relief = float(np.max(finite_patch) - np.min(finite_patch)) if finite_patch.size >= 4 else float("nan")
    return s_val, e_val, relief


def _era5_features_for_date(cell_data: dict[str, list[Any]], date_str: str) -> tuple[float, float, float, float]:
    times: list[str] = cell_data["time"]
    precip: list[float] = cell_data["precip"]
    try:
        idx = times.index(date_str)
    except ValueError:
        return float("nan"), float("nan"), float("nan"), float("nan")
    if idx < 6:
        return float("nan"), float("nan"), float("nan"), float("nan")
    r24 = float(precip[idx])
    r72 = float(sum(precip[idx - 2 : idx + 1]))
    r7d = float(sum(precip[idx - 6 : idx + 1]))
    weights = [math.exp(-k / 1.5) for k in range(7)]
    ari = sum(precip[idx - k] * w for k, w in enumerate(weights))
    sat = float(-math.expm1(-ari / 85.0))
    return r24, r72, r7d, sat


def build_real_training_corpus(
    road_points: list[tuple[float, float, str]],
    *,
    bg_ratio: int = 4,
    seed: int = 42,
) -> tuple[list[SampleRow], dict[str, Any]]:
    """Build leakage-free positive (NASA COOLR) + buffered background road corpus across all 8 NER states."""
    adm1 = DATA / "raw" / "india-adm1.geojson"
    coolr = DATA / "raw" / "nasa_glc_coolr.csv"
    state_geoms = load_ner_state_polygons(adm1, NER_STATES)
    events, coolr_stats = parse_coolr_csv(coolr, state_geometries=state_geoms, bounds=NER_FULL_BOUNDS)
    if not events:
        raise RuntimeError("No NASA COOLR events parsed for NER")

    rng = np.random.default_rng(seed)
    start_dt = datetime(2007, 4, 11, tzinfo=UTC)
    end_dt = datetime(2017, 7, 12, tzinfo=UTC)
    total_days = (end_dt - start_dt).days

    pos_coords = np.array([(ev.lon, ev.lat) for ev in events], dtype=float)
    pos_days = np.array([(ev.event_date - start_dt).days for ev in events], dtype=int)

    # Sample spatiotemporally buffered background points on real NER road segments
    bg_candidates: list[tuple[float, float, datetime, str]] = []
    target_bg = len(events) * bg_ratio
    attempts = 0
    while len(bg_candidates) < target_bg and attempts < target_bg * 25:
        attempts += 1
        lon, lat, state_name = road_points[int(rng.integers(0, len(road_points)))]
        day_offset = int(rng.integers(7, total_days + 1))
        # Spatiotemporal buffer: reject if within ~30 km (0.3 deg) AND within 14 days of any observed event
        d_lon = (pos_coords[:, 0] - lon) * math.cos(math.radians(lat)) * 111.0
        d_lat = (pos_coords[:, 1] - lat) * 111.0
        dist_km = np.hypot(d_lon, d_lat)
        dt_days = np.abs(pos_days - day_offset)
        if np.any((dist_km < 30.0) & (dt_days <= 14)):
            continue
        bg_candidates.append((lon, lat, start_dt + timedelta(days=day_offset), state_name))

    needed_tiles = {(math.floor(ev.lon), math.floor(ev.lat)) for ev in events} | {
        (math.floor(lon), math.floor(lat)) for lon, lat, _, _ in bg_candidates
    }
    prefetch_dem_tiles(needed_tiles, provider="copernicus")
    tile_cache: dict[tuple[int, int], tuple[np.ndarray, np.ndarray, Any]] = {}

    hist_grid_deg = 0.5
    grid_points = sorted(
        {
            (round(round(lon / hist_grid_deg) * hist_grid_deg, 2), round(round(lat / hist_grid_deg) * hist_grid_deg, 2))
            for lon, lat in (
                [(ev.lon, ev.lat) for ev in events] + [(lon, lat) for lon, lat, _, _ in bg_candidates]
            )
        }
    )
    era5 = fetch_era5_daily_history(
        grid_points,
        cache_path=DATA / "raw" / "era5_ner_2007_2017.json",
    )

    samples: list[SampleRow] = []

    def add_sample(
        sid: str,
        label: int,
        lon: float,
        lat: float,
        dt: datetime,
        state_name: str,
        acc_m: float | None,
    ) -> None:
        glon = round(round(lon / hist_grid_deg) * hist_grid_deg, 2)
        glat = round(round(lat / hist_grid_deg) * hist_grid_deg, 2)
        cell = era5.get(f"{glon:.2f},{glat:.2f}")
        if not cell:
            return
        date_str = dt.strftime("%Y-%m-%d")
        r24, r72, r7d, sat = _era5_features_for_date(cell, date_str)
        if not math.isfinite(r24):
            return
        slope_deg, elev_m, relief_m = _sample_dem_point(lon, lat, tile_cache)
        if not math.isfinite(slope_deg):
            return
        angle = 2.0 * math.pi * (dt.month / 12.0)
        samples.append(
            SampleRow(
                sample_id=sid,
                label=label,
                lon=lon,
                lat=lat,
                date_str=date_str,
                year=dt.year,
                month=dt.month,
                state_name=state_name,
                accuracy_m=acc_m,
                features=(
                    slope_deg,
                    elev_m,
                    relief_m,
                    r24,
                    r72,
                    r7d,
                    sat,
                    math.sin(angle),
                    math.cos(angle),
                ),
            )
        )

    for ev in events:
        add_sample(
            ev.event_id, 1, ev.lon, ev.lat, ev.event_date, ev.state_name or "Unknown", ev.location_accuracy_m
        )
    for idx, (lon, lat, dt, sname) in enumerate(bg_candidates):
        add_sample(f"bg-{idx}", 0, lon, lat, dt, sname, None)

    meta = {
        "coolr_sha256": sha256_file(coolr),
        "coolr_stats": coolr_stats,
        "era5_cells": len(era5),
        "total_samples": len(samples),
        "positives": sum(s.label for s in samples),
        "background": sum(1 - s.label for s in samples),
        "buffer_rule": "spatiotemporal exclusion: >=30 km OR >14 days from any COOLR event",
    }
    return samples, meta


def _make_candidates(pos_weight: float) -> dict[str, Any]:
    return {
        "rainfall_threshold_baseline": RainfallThresholdBaseline(),
        "logistic_regression": Pipeline([
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(max_iter=1000, class_weight="balanced", C=0.5, random_state=42)),
        ]),
        "random_forest": Pipeline([
            ("imputer", SimpleImputer(strategy="median")),
            ("clf", RandomForestClassifier(
                n_estimators=300, max_depth=8, min_samples_leaf=5,
                class_weight="balanced_subsample", random_state=42, n_jobs=4,
            )),
        ]),
        "hist_gradient_boosting": HistGradientBoostingClassifier(
            max_iter=220, max_depth=4, learning_rate=0.05, l2_regularization=2.0,
            class_weight="balanced", random_state=42,
        ),
        "xgboost": XGBClassifier(
            n_estimators=220, max_depth=4, learning_rate=0.045, subsample=0.85,
            colsample_bytree=0.85, reg_lambda=2.0, scale_pos_weight=pos_weight,
            eval_metric="logloss", random_state=42, n_jobs=4,
        ),
    }


def evaluate_and_train(
    samples: list[SampleRow],
    corpus_meta: dict[str, Any],
    *,
    artifact_dir: Path,
    model_bundle_path: Path,
) -> dict[str, Any]:
    x = np.array([s.features for s in samples], dtype=float)
    y = np.array([s.label for s in samples], dtype=int)
    years = np.array([s.year for s in samples], dtype=int)
    months = np.array([s.month for s in samples], dtype=int)
    states = np.array([s.state_name for s in samples])
    accs = np.array([s.accuracy_m if s.accuracy_m is not None else float("inf") for s in samples])

    # Chronological holdout: train <= 2015, test >= 2016
    train_mask = years <= 2015
    test_mask = years >= 2016
    x_train, y_train = x[train_mask], y[train_mask]
    x_test, y_test = x[test_mask], y[test_mask]
    pos_weight = float((y_train == 0).sum() / max(1, (y_train == 1).sum()))

    chronological_results: dict[str, Any] = {}
    fitted_models: dict[str, Any] = {}
    for name, est in _make_candidates(pos_weight).items():
        est.fit(x_train, y_train)
        probs = est.predict_proba(x_test)[:, 1]
        chronological_results[name] = compute_metrics(y_test, probs)
        fitted_models[name] = est

    # Leave-One-State-Out Spatial CV across the 8 NER states
    gkf = GroupKFold(n_splits=min(8, len(np.unique(states))))
    spatial_results: dict[str, Any] = {}
    for name in _make_candidates(pos_weight):
        oof_probs = np.zeros(len(y), dtype=float)
        for tr_idx, va_idx in gkf.split(x, y, groups=states):
            pw = float((y[tr_idx] == 0).sum() / max(1, (y[tr_idx] == 1).sum()))
            est = _make_candidates(pw)[name]
            est.fit(x[tr_idx], y[tr_idx])
            oof_probs[va_idx] = est.predict_proba(x[va_idx])[:, 1]
        spatial_results[name] = compute_metrics(y, oof_probs)

    # Select best model by mean of chronological PR-AUC and spatial PR-AUC (tie-break: lower Brier)
    ml_names = [k for k in chronological_results if k != "rainfall_threshold_baseline"]
    best_name = max(
        ml_names,
        key=lambda n: (
            0.5 * ((chronological_results[n]["pr_auc"] or 0.0) + (spatial_results[n]["pr_auc"] or 0.0)),
            -chronological_results[n]["brier"],
        ),
    )

    # Calibrate selected model with sigmoid Platt scaling on training fold (no test leakage)
    base_est = _make_candidates(pos_weight)[best_name]
    calibrated = CalibratedClassifierCV(base_est, method="sigmoid", cv=5)
    calibrated.fit(x_train, y_train)
    cal_test_probs = calibrated.predict_proba(x_test)[:, 1]
    cal_metrics = compute_metrics(y_test, cal_test_probs)

    # Subgroup analysis on chronological holdout
    monsoon_mask = np.isin(months[test_mask], [6, 7, 8, 9])
    subgroups: dict[str, Any] = {
        "monsoon_JJAS": compute_metrics(y_test[monsoon_mask], cal_test_probs[monsoon_mask]) if monsoon_mask.any() else None,
        "non_monsoon": compute_metrics(y_test[~monsoon_mask], cal_test_probs[~monsoon_mask]) if (~monsoon_mask).any() else None,
        "by_state": {},
    }
    for st in sorted(set(states[test_mask])):
        sm = states[test_mask] == st
        if sm.sum() >= 10:
            subgroups["by_state"][st] = compute_metrics(y_test[sm], cal_test_probs[sm])

    # Permutation importance on chronological holdout
    perm = permutation_importance(calibrated, x_test, y_test, n_repeats=15, scoring="average_precision", random_state=42)
    importances = sorted(
        [
            {"feature": f, "importance_mean": round(float(m), 4), "importance_std": round(float(s), 4)}
            for f, m, s in zip(REAL_FEATURES, perm.importances_mean, perm.importances_std, strict=True)
        ],
        key=lambda item: item["importance_mean"],
        reverse=True,
    )

    # Refit final calibrated model on full validated corpus for production deployment
    full_pos_weight = float((y == 0).sum() / max(1, (y == 1).sum()))
    final_calibrated = CalibratedClassifierCV(_make_candidates(full_pos_weight)[best_name], method="sigmoid", cv=5)
    final_calibrated.fit(x, y)

    # Also train a 3-feature compatible XGBoost artifact at DATA / "hazard.ubj" for legacy signature compatibility
    x_3f = np.column_stack((x[:, 0], x[:, 6], x[:, 3]))
    xgb_3f = XGBClassifier(
        n_estimators=180, max_depth=4, learning_rate=0.05, subsample=0.85,
        monotone_constraints=(1, 1, 1), scale_pos_weight=full_pos_weight,
        eval_metric="logloss", random_state=42, n_jobs=4,
    )
    xgb_3f.fit(x_3f, y)
    with atomic_data_file(DATA / "hazard.ubj") as tmp_ubj:
        xgb_3f.save_model(tmp_ubj)

    bundle = {
        "model": final_calibrated,
        "model_name": best_name,
        "calibration": "sigmoid (Platt 5-fold)",
        "features": list(REAL_FEATURES),
        "trained_at": datetime.now(UTC).isoformat(),
        "corpus_meta": corpus_meta,
        "chronological_metrics": cal_metrics,
        "spatial_cv_metrics": spatial_results[best_name],
    }
    with atomic_data_file(model_bundle_path) as tmp_bundle:
        joblib.dump(bundle, tmp_bundle, compress=3)
    import skops.io as sio

    skops_path = model_bundle_path.with_name("hazard_bundle.skops")
    with atomic_data_file(skops_path) as tmp_skops:
        sio.dump(bundle, tmp_skops)
    bundle_sha = sha256_file(model_bundle_path)
    skops_sha = sha256_file(skops_path)
    ubj_sha = sha256_file(DATA / "hazard.ubj")

    manifest_payload = {
        "schema_version": "1.0",
        "generated_at": datetime.now(UTC).isoformat(),
        "selected_model": best_name,
        "feature_schema": list(REAL_FEATURES),
        "artifacts": {
            skops_path.name: {"sha256": skops_sha, "format": "skops_trusted_allowlist"},
            model_bundle_path.name: {"sha256": bundle_sha, "format": "joblib_calibrated_sklearn"},
            "hazard.ubj": {"sha256": ubj_sha, "format": "xgboost_ubjson"},
        },
        "training_datasets": {
            p.name: sha256_file(p)
            for p in (
                DATA / "raw" / "nasa_glc_coolr.csv",
                DATA / "raw" / "era5_ner_2007_2017.json",
                DATA / "raw" / "ner_road_midpoints.json",
            )
            if p.is_file()
        },
    }
    with atomic_data_file(model_bundle_path.with_name("hazard_manifest.json")) as tmp_manifest:
        tmp_manifest.write_text(json.dumps(manifest_payload, indent=2), encoding="utf-8")

    report = {
        "generated_at": datetime.now(UTC).isoformat(),
        "dataset": corpus_meta,
        "split": {
            "chronological_train_years": "<=2015",
            "chronological_test_years": ">=2016",
            "train_n": int(train_mask.sum()),
            "train_positives": int(y_train.sum()),
            "test_n": int(test_mask.sum()),
            "test_positives": int(y_test.sum()),
            "spatial_cv": "8-fold GroupKFold by NER State",
            "high_accuracy_events_le5km": int((accs[y == 1] <= 5000).sum()),
        },
        "chronological_holdout_uncalibrated": chronological_results,
        "spatial_cv_uncalibrated": spatial_results,
        "selected_model": best_name,
        "selected_calibrated_chronological": cal_metrics,
        "selected_subgroups_chronological": subgroups,
        "permutation_importance": importances,
        "artifacts": {
            "hazard_bundle_path": str(model_bundle_path),
            "hazard_bundle_sha256": bundle_sha,
            "hazard_ubj_sha256": sha256_file(DATA / "hazard.ubj"),
        },
        "scientific_caveats": [
            "NASA COOLR is a presence-only catalog with reporting bias toward populated corridors; background samples are spatiotemporally buffered unreported road cells, not confirmed safe days.",
            "ERA5 precipitation has 0.25-degree spatial resolution and misses localized orographic cloudbursts.",
            "Probabilities reflect relative hazard conditioned on the 1:4 training sampling ratio and are best interpreted as calibrated relative susceptibility/hazard scores rather than absolute annual failure rates.",
        ],
    }
    artifact_dir.mkdir(parents=True, exist_ok=True)
    with atomic_data_file(artifact_dir / "evaluation_report.json") as tmp_rep:
        tmp_rep.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report
