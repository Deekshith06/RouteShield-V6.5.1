"""Phase 2 ML hazard model, calibration, adversarial edge-case, and evaluation report tests."""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pytest
from ner import ml_hazard_model
from ner.hazard_training import compute_metrics

ROOT = Path(__file__).resolve().parents[2]
REPORT_PATH = ROOT / "artifacts" / "model-evaluation" / "evaluation_report.json"


def test_real_hazard_bundle_loads_and_scores_cleanly() -> None:
    model, digest = ml_hazard_model.load_model_with_digest()
    assert len(digest) == 64
    assert hasattr(model, "predict_proba")

    # Steep saturated heavy rain vs dry gentle valley
    slopes = np.array([42.0, 2.0, np.nan, 35.0], dtype=float)
    sats = np.array([0.85, 0.05, 0.50, np.nan], dtype=float)
    rains = np.array([250.0, 0.0, 80.0, 120.0], dtype=float)
    scores = ml_hazard_model.score(model, slopes, sats, rains)

    assert scores.shape == (4,)
    assert np.isfinite(scores[0]) and 0.0 <= scores[0] <= 1.0
    assert np.isfinite(scores[1]) and 0.0 <= scores[1] <= 1.0
    assert scores[0] > scores[1]
    # Missing observations MUST stay NaN (never fabricated as zero risk)
    assert math.isnan(scores[2])
    assert math.isnan(scores[3])


def test_extreme_and_ood_inputs_stay_bounded() -> None:
    model, _ = ml_hazard_model.load_model_with_digest()
    slopes = np.array([0.0, 88.0, 89.9], dtype=float)
    elevs = np.array([40.0, 4200.0, 5000.0], dtype=float)
    r24 = np.array([0.0, 400.0, 600.0], dtype=float)
    r72 = np.array([0.0, 650.0, 900.0], dtype=float)
    r7d = np.array([0.0, 1100.0, 1400.0], dtype=float)
    sat = np.array([0.0, 1.0, 1.0], dtype=float)
    probs = ml_hazard_model.score_9features(model, slopes, elevs, r24, r72, r7d, sat, month=7)
    assert np.all(np.isfinite(probs))
    assert np.all((probs >= 0.0) & (probs <= 1.0))


def test_corrupt_bundle_fails_cleanly(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    bad_bundle = tmp_path / "hazard_bundle.joblib"
    bad_model = tmp_path / "hazard.ubj"
    bad_bundle.write_bytes(b"not-a-valid-joblib-archive")
    monkeypatch.setattr(ml_hazard_model, "MODEL_PATH", bad_model)
    with pytest.raises((ValueError, EOFError, OSError)):
        ml_hazard_model.load_model_with_digest()


def test_evaluation_report_meets_scientific_rigor_and_beats_baseline() -> None:
    assert REPORT_PATH.exists(), "Run Phase 2 real training benchmark first"
    rep = json.loads(REPORT_PATH.read_text(encoding="utf-8"))
    assert rep["dataset"]["positives"] == 467
    assert rep["dataset"]["background"] == 1868
    assert rep["split"]["chronological_train_years"] == "<=2015"
    assert rep["split"]["chronological_test_years"] == ">=2016"
    assert rep["split"]["spatial_cv"] == "8-fold GroupKFold by NER State"

    baseline = rep["chronological_holdout_uncalibrated"]["rainfall_threshold_baseline"]
    selected = rep["chronological_holdout_uncalibrated"][rep["selected_model"]]
    assert selected["roc_auc"] > baseline["roc_auc"]
    assert selected["pr_auc"] > baseline["pr_auc"]
    assert selected["brier"] < baseline["brier"]
    assert selected["ece"] < baseline["ece"]
    assert len(rep["scientific_caveats"]) >= 3


def test_parse_weather_extended_rejects_bad_payload_and_preserves_legacy_3tuple() -> None:
    from datetime import UTC, datetime, timedelta

    anchor = datetime(2026, 7, 15, 12, 0, tzinfo=UTC)
    start = anchor - timedelta(hours=167)
    times = [(start + timedelta(hours=i)).isoformat() for i in range(168 + 24)]
    precip = [1.0] * 168 + [2.0] * 24
    payload = {"hourly": {"time": times, "precipitation": precip}}
    r24, f24, r72, r7d, sat = ml_hazard_model.parse_weather_extended(payload, anchor)
    assert r24 == pytest.approx(24.0)
    assert f24 == pytest.approx(48.0)
    assert r72 == pytest.approx(72.0)
    assert r7d == pytest.approx(168.0)
    assert 0.0 < sat < 1.0
    assert ml_hazard_model.parse_weather(payload, anchor) == pytest.approx((24.0, 48.0, sat))

    bad = {"hourly": {"time": times, "precipitation": [-1.0] + precip[1:]}}
    with pytest.raises(ValueError, match="negative"):
        ml_hazard_model.parse_weather_extended(bad, anchor)

    metrics = compute_metrics(np.array([0, 1, 0, 1]), np.array([0.1, 0.9, 0.2, 0.8]))
    assert metrics["roc_auc"] == pytest.approx(1.0)
