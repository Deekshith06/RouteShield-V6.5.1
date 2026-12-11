import argparse
import asyncio
import hashlib
import hmac
import itertools
import json
import logging
import math
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import asyncpg
import httpx
import joblib
import numpy as np
import skops.io as sio
from numpy.typing import NDArray
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from xgboost import XGBClassifier
from xgboost.core import XGBoostError

from .config import DATA, GEOGRAPHY_LOCK, MIN_TERRAIN_COVERAGE, MODEL_PATH, database_url, hazard_model_read_path
from .data_files import atomic_data_file

WEATHER = "https://api.open-meteo.com/v1/forecast"
FLOOD_API = "https://flood-api.open-meteo.com/v1/flood"
FEATURES = ("slope_deg", "soil_saturation_index", "rainfall_mm_24h")
LOG = logging.getLogger(__name__)
GRID_DEGREES = 0.25


def synthetic_history(n: int, seed: int) -> tuple[NDArray[np.float64], NDArray[np.int_]]:
    rng = np.random.default_rng(seed)
    slope = np.clip(rng.gamma(2.5, 10, n), 0, 80)
    rainfall = np.clip(rng.gamma(1.5, 32, n), 0, 300)
    saturation = rng.beta(2, 2, n)
    critical = (slope >= 30) & (rainfall >= 80)
    log_odds = -4.8 + 0.049 * slope + 0.020 * rainfall + 2.0 * saturation + 0.75 * critical
    likelihood = 1 / (1 + np.exp(-log_odds))
    return np.column_stack((slope, saturation, rainfall)), rng.binomial(1, likelihood)


def train() -> None:
    x, y = synthetic_history(45_000, 17)
    test_x, test_y = synthetic_history(10_000, 29)
    model = XGBClassifier(n_estimators=220, max_depth=4, learning_rate=0.055,
                          subsample=0.85, monotone_constraints=(1, 1, 1),
                          eval_metric="logloss", random_state=17, n_jobs=4)
    model.fit(x, y)
    probabilities = model.predict_proba(test_x)[:, 1]
    print({"validation": "synthetic holdout", "roc_auc": float(roc_auc_score(test_y, probabilities)),
           "average_precision": float(average_precision_score(test_y, probabilities)),
           "brier": float(brier_score_loss(test_y, probabilities))})
    with atomic_data_file(MODEL_PATH) as temporary:
        model.save_model(temporary)
        candidate = XGBClassifier()
        candidate.load_model(temporary)


class CalibratedHazardModel:
    """Wrapper around trained sklearn/calibrated hazard bundle with 9-feature and 3-feature compatibility."""

    def __init__(self, bundle: dict[str, object]) -> None:
        estimator = bundle.get("model")
        if estimator is None or not hasattr(estimator, "predict_proba"):
            raise ValueError("Invalid hazard bundle: missing estimator with predict_proba")
        self.estimator = estimator
        self.model_name = str(bundle.get("model_name", "calibrated_bundle"))
        self.features = tuple(str(f) for f in bundle.get("features", ()))

    def predict_9features(
        self,
        slopes: NDArray[np.float64],
        elevations: NDArray[np.float64],
        relief: NDArray[np.float64],
        rain_24h: NDArray[np.float64],
        rain_72h: NDArray[np.float64],
        rain_7d: NDArray[np.float64],
        saturation: NDArray[np.float64],
        monsoon_sin: NDArray[np.float64],
        monsoon_cos: NDArray[np.float64],
    ) -> NDArray[np.float64]:
        features = np.column_stack((
            slopes,
            elevations,
            relief,
            rain_24h,
            rain_72h,
            rain_7d,
            saturation,
            monsoon_sin,
            monsoon_cos,
        ))
        valid = np.isfinite(features).all(axis=1)
        result = np.full(len(slopes), np.nan)
        if valid.any():
            result[valid] = np.clip(self.estimator.predict_proba(features[valid])[:, 1], 0.0, 1.0)
        return result

    def predict_proba(self, x3: NDArray[np.float64]) -> NDArray[np.float64]:
        if x3.shape[1] == 9:
            return self.estimator.predict_proba(x3)
        slopes = x3[:, 0]
        sat = x3[:, 1]
        r24 = x3[:, 2]
        now_month = datetime.now(UTC).month
        angle = 2.0 * math.pi * (now_month / 12.0)
        elev = np.clip(slopes * 20.0 + 120.0, 50.0, 3500.0)
        relief = np.clip(slopes * 2.8, 5.0, 600.0)
        r72 = r24 * 1.85
        r7d = r24 * 2.8 + sat * 55.0
        msin = np.full(len(slopes), math.sin(angle))
        mcos = np.full(len(slopes), math.cos(angle))
        p1 = self.predict_9features(slopes, elev, relief, r24, r72, r7d, sat, msin, mcos)
        return np.column_stack((1.0 - p1, p1))


def _verify_artifact_manifest(artifact_path: Path) -> str:
    """Verify model artifact SHA-256 against trusted hazard_manifest.json before deserialization."""
    manifest_path = artifact_path.with_name("hazard_manifest.json")
    if not manifest_path.is_file():
        raise ValueError(f"Missing trusted hazard_manifest.json for artifact {artifact_path.name}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    artifacts = manifest.get("artifacts", {})
    entry = artifacts.get(artifact_path.name) if isinstance(artifacts, dict) else None
    sha_val = entry.get("sha256") if isinstance(entry, dict) else None
    if not sha_val or not isinstance(sha_val, str):
        raise ValueError(f"Artifact '{artifact_path.name}' is not registered in {manifest_path}")
    expected_sha = sha_val.strip().lower()
    actual_sha = hashlib.sha256(artifact_path.read_bytes()).hexdigest()
    if not hmac.compare_digest(actual_sha, expected_sha):
        raise ValueError(
            f"Hazard model integrity verification failed for {artifact_path.name}: "
            f"expected {expected_sha}, got {actual_sha}"
        )
    return actual_sha


TRUSTED_SKOPS_TYPES: list[str] = [
    "numpy.dtype",
    "sklearn.calibration._CalibratedClassifier",
    "sklearn.calibration._SigmoidCalibration",
    "sklearn.tree._tree.Tree",
    "sklearn.ensemble._forest.RandomForestClassifier",
]


def load_model_with_digest() -> tuple[XGBClassifier | CalibratedHazardModel, str]:
    model_path = hazard_model_read_path(MODEL_PATH)
    skops_path = model_path.with_name("hazard_bundle.skops")
    if skops_path.exists():
        digest = _verify_artifact_manifest(skops_path)
        try:
            untrusted = sio.get_untrusted_types(file=skops_path)
            disallowed = [t for t in untrusted if t not in TRUSTED_SKOPS_TYPES]
            if disallowed:
                raise ValueError(f"Disallowed skops types in {skops_path.name}: {disallowed}")
            bundle = sio.load(skops_path, trusted=TRUSTED_SKOPS_TYPES)
        except ValueError:
            raise
        except Exception as exc:
            raise ValueError(f"Corrupt skops hazard bundle at {skops_path}: {exc}") from exc
        if not isinstance(bundle, dict):
            raise ValueError("Corrupt skops hazard bundle format")
        return CalibratedHazardModel(bundle), digest

    bundle_path = model_path.with_name("hazard_bundle.joblib")
    if bundle_path.exists():
        digest = _verify_artifact_manifest(bundle_path)
        try:
            bundle = joblib.load(bundle_path)
        except Exception as exc:
            raise ValueError(f"Corrupt hazard bundle at {bundle_path}: {exc}") from exc
        if not isinstance(bundle, dict):
            raise ValueError("Corrupt hazard bundle format")
        return CalibratedHazardModel(bundle), digest
    digest = _verify_artifact_manifest(model_path)
    data = model_path.read_bytes()
    model = XGBClassifier(n_jobs=2)
    model.load_model(bytearray(data))
    return model, digest


def load_model() -> XGBClassifier | CalibratedHazardModel:
    model, _ = load_model_with_digest()
    return model


def score(model: XGBClassifier | CalibratedHazardModel, slopes: NDArray[np.float64], saturation: NDArray[np.float64],
          rainfall: NDArray[np.float64]) -> NDArray[np.float64]:
    # No observation is represented as NaN on input and left unscored.
    features = np.column_stack((slopes, saturation, rainfall))
    valid = np.isfinite(features).all(axis=1)
    result = np.full(len(slopes), np.nan)
    if valid.any():
        result[valid] = model.predict_proba(features[valid])[:, 1]
    return result


def score_9features(
    model: XGBClassifier | CalibratedHazardModel,
    slopes: NDArray[np.float64],
    elevations: NDArray[np.float64],
    rain_24h: NDArray[np.float64],
    rain_72h: NDArray[np.float64],
    rain_7d: NDArray[np.float64],
    saturation: NDArray[np.float64],
    *,
    month: int | None = None,
) -> NDArray[np.float64]:
    if not isinstance(model, CalibratedHazardModel):
        return score(model, slopes, saturation, rain_24h)
    relief = np.clip(np.where(np.isfinite(slopes), slopes * 2.8, np.nan), 5.0, 600.0)
    m = datetime.now(UTC).month if month is None else month
    angle = 2.0 * math.pi * (m / 12.0)
    msin = np.full(len(slopes), math.sin(angle))
    mcos = np.full(len(slopes), math.cos(angle))
    return model.predict_9features(slopes, elevations, relief, rain_24h, rain_72h, rain_7d, saturation, msin, mcos)


def batches(values: list[tuple[float, float]], size: int) -> Iterator[list[tuple[float, float]]]:
    for start in range(0, len(values), size):
        yield values[start:start + size]


def provider_time(value: str) -> datetime:
    timestamp = datetime.fromisoformat(value)
    return timestamp.replace(tzinfo=UTC) if timestamp.tzinfo is None else timestamp.astimezone(UTC)


def parse_weather_extended(payload: object, anchor: datetime) -> tuple[float, float, float, float, float]:
    """Return (rain_24h, forecast_24h, rain_72h, rain_7d, soil_saturation_index)."""
    if not isinstance(payload, dict) or not isinstance(payload.get("hourly"), dict):
        raise TypeError("Missing hourly observations")
    hourly = payload["hourly"]
    raw_times, raw_precipitation = hourly.get("time"), hourly.get("precipitation")
    if not isinstance(raw_times, list) or not isinstance(raw_precipitation, list):
        raise TypeError("Missing precipitation arrays")
    if len(raw_times) != len(raw_precipitation) or not all(isinstance(item, str) for item in raw_times):
        raise ValueError("Invalid precipitation arrays")

    times = [provider_time(value) for value in raw_times]
    # Open-Meteo precipitation is accumulated over the hour ending at each timestamp.
    cutoff = times.index(anchor) + 1
    if cutoff < 72 or cutoff + 24 > len(times):
        raise ValueError("Weather requires 72 completed hours and 24 following hours")
    first, last = max(0, cutoff - 168), cutoff + 24
    window_times = times[first:last]
    if any(later - earlier != timedelta(hours=1) for earlier, later in itertools.pairwise(window_times)):
        raise ValueError("Non-contiguous hourly precipitation")
    raw_window = raw_precipitation[first:last]
    if not all(type(value) in (int, float) for value in raw_window):
        raise ValueError("Missing or nonnumeric precipitation")
    precipitation = np.asarray(raw_window, dtype=float)
    if not np.isfinite(precipitation).all() or (precipitation < 0).any():
        raise ValueError("Nonfinite or negative precipitation")
    past_all = precipitation[:-24]
    future = precipitation[-24:]
    past_72 = past_all[-72:]
    hourly_weights = np.exp(-np.arange(71, -1, -1) / 36)
    antecedent = float(past_72 @ hourly_weights)
    saturation = float(-np.expm1(-antecedent / 85))
    rain_24h = float(past_72[-24:].sum())
    rain_72h = float(past_72.sum())
    rain_7d = float(past_all.sum()) if len(past_all) >= 144 else float(past_72.sum() * (168.0 / len(past_all)))
    return rain_24h, float(future.sum()), rain_72h, rain_7d, saturation


def parse_weather(payload: object, anchor: datetime) -> tuple[float, float, float]:
    rain_24h, forecast_24h, _r72, _r7d, saturation = parse_weather_extended(payload, anchor)
    return rain_24h, forecast_24h, saturation


async def _get_with_retry(
    http: httpx.AsyncClient, url: str, params: dict[str, object], *, max_attempts: int = 4
) -> httpx.Response:
    last_exc: Exception | None = None
    for attempt in range(max_attempts):
        try:
            response = await http.get(url, params=params)
            if (response.status_code == 429 or response.status_code >= 500) and attempt < max_attempts - 1:
                await asyncio.sleep(0.8 * (2**attempt))
                continue
            response.raise_for_status()
            return response
        except httpx.HTTPError as exc:
            last_exc = exc
            if attempt < max_attempts - 1:
                await asyncio.sleep(0.6 * (2**attempt))
                continue
            raise
    assert last_exc is not None
    raise last_exc


async def grid_weather(points: list[tuple[float, float]], anchor: datetime,
                       ) -> dict[tuple[float, float], tuple[float, float, float, float, float]]:
    output: dict[tuple[float, float], tuple[float, float, float, float, float]] = {}
    async with httpx.AsyncClient(timeout=45) as http:
        for idx, group in enumerate(batches(points, 25)):
            if idx:
                await asyncio.sleep(0.15)
            try:
                response = await _get_with_retry(http, WEATHER, {
                    "latitude": ",".join(str(lat) for _, lat in group),
                    "longitude": ",".join(str(lon) for lon, _ in group),
                    "hourly": "precipitation", "past_days": 7, "forecast_days": 2,
                    "timezone": "GMT", "timeformat": "iso8601",
                })
                payload = response.json()
                records = payload if isinstance(payload, list) else [payload]
                if len(records) != len(group):
                    raise ValueError("Unexpected weather response count")
            except (httpx.HTTPError, ValueError):
                LOG.warning("Skipping failed weather request for %d cells", len(group), exc_info=True)
                continue
            for point, record in zip(group, records, strict=True):
                try:
                    output[point] = parse_weather_extended(record, anchor)
                except (ValueError, TypeError, OverflowError):
                    LOG.warning("Skipping invalid Open-Meteo cell %s", point)
    return output


async def grid_flood(points: list[tuple[float, float]]) -> dict[tuple[float, float], float | None]:
    """Fetch GloFAS daily river discharge (m^3/s) per 0.25 deg cell from Open-Meteo Flood API."""
    output: dict[tuple[float, float], float | None] = {}
    async with httpx.AsyncClient(timeout=30) as http:
        for idx, group in enumerate(batches(points, 25)):
            if idx:
                await asyncio.sleep(0.35)
            try:
                response = await _get_with_retry(
                    http,
                    FLOOD_API,
                    {
                        "latitude": ",".join(str(lat) for _, lat in group),
                        "longitude": ",".join(str(lon) for lon, _ in group),
                        "daily": "river_discharge",
                        "past_days": 3,
                        "forecast_days": 2,
                    },
                )
                payload = response.json()
                records = payload if isinstance(payload, list) else [payload]
                if len(records) != len(group):
                    continue
                for point, record in zip(group, records, strict=True):
                    daily = record.get("daily") if isinstance(record, dict) else None
                    vals = daily.get("river_discharge") if isinstance(daily, dict) else None
                    if isinstance(vals, list):
                        finite = [float(v) for v in vals if isinstance(v, (int, float)) and np.isfinite(v) and v >= 0]
                        output[point] = max(finite) if finite else None
            except (httpx.HTTPError, ValueError, TypeError):
                LOG.warning("Skipping failed Open-Meteo Flood request for %d cells", len(group))
    return output


def flood_hazard_from_discharge(discharge_m3s: float | None, rain_24h: float, elevation_m: float | None) -> float | None:
    """Compute flood exposure index [0,1] separating valley inundation risk from steep-slope landslide risk."""
    if discharge_m3s is None or not np.isfinite(discharge_m3s):
        return None
    # Low-elevation river corridor sensitivity + GloFAS discharge log-scaling + heavy 24h precipitation
    elev_factor = 1.0 if elevation_m is None else float(np.clip(1.0 - max(0.0, elevation_m - 120.0) / 1400.0, 0.15, 1.0))
    q_norm = float(1.0 - np.exp(-max(0.0, discharge_m3s) / 500.0))
    r_norm = float(1.0 - np.exp(-max(0.0, rain_24h) / 120.0))
    return float(np.clip(0.55 * q_norm * elev_factor + 0.45 * r_norm * elev_factor, 0.0, 1.0))


async def refresh(conn: asyncpg.Connection, model: XGBClassifier | CalibratedHazardModel, digest: str) -> int:
    requested_at = datetime.now(UTC)
    anchor = requested_at.replace(minute=0, second=0, microsecond=0)
    async with conn.transaction(isolation="repeatable_read", readonly=True):
        generation = await conn.fetchval("SELECT value FROM geography_generation WHERE singleton")
        if generation is None:
            raise RuntimeError("Missing geography generation; apply the database migration")
        rows = await conn.fetch("""
            SELECT id, elevation_m, CASE WHEN terrain_coverage >= $2::real THEN slope_deg END AS slope_deg,
              round(ST_X(p)/$1::float8)*$1 AS lon,round(ST_Y(p)/$1::float8)*$1 AS lat
            FROM road_segments CROSS JOIN LATERAL
              (SELECT ST_LineInterpolatePoint(geom,0.5) AS p) midpoint
            ORDER BY id
        """, GRID_DEGREES, MIN_TERRAIN_COVERAGE)
    if not rows:
        raise RuntimeError("Import the road network before refreshing weather")

    points = sorted({(row["lon"], row["lat"]) for row in rows})
    weather, flood = await asyncio.gather(grid_weather(points, anchor), grid_flood(points))
    LOG.info("Weather refresh received %d/%d weather cells and %d flood cells", len(weather), len(points), len(flood))
    selected = [row for row in rows if (row["lon"], row["lat"]) in weather]
    if not selected:
        raise RuntimeError("No usable weather cells; existing edge observations were retained")
    conditions = np.asarray([weather[row["lon"], row["lat"]] for row in selected], dtype=float)
    slopes = np.asarray([row["slope_deg"] if row["slope_deg"] is not None else np.nan for row in selected], dtype=float)
    elevs = np.asarray([row["elevation_m"] if row["elevation_m"] is not None else np.nan for row in selected], dtype=float)
    eff_rain24 = np.maximum(conditions[:, 0], conditions[:, 1])
    eff_rain72 = conditions[:, 2] + np.maximum(0.0, conditions[:, 1] - conditions[:, 0])
    eff_rain7d = conditions[:, 3] + np.maximum(0.0, conditions[:, 1] - conditions[:, 0])
    saturation = conditions[:, 4]
    scores = await asyncio.to_thread(
        score_9features,
        model,
        slopes,
        elevs,
        eff_rain24,
        eff_rain72,
        eff_rain7d,
        saturation,
        month=anchor.month,
    )
    records = []
    for row, (observed, forecast, _r72, _r7d, soil), risk in zip(selected, conditions, scores, strict=True):
        q_m3s = flood.get((row["lon"], row["lat"]))
        f_score = flood_hazard_from_discharge(q_m3s, max(observed, forecast), row["elevation_m"])
        records.append((
            row["id"], float(observed), float(forecast), float(soil),
            float(GRID_DEGREES),
            float(q_m3s) if q_m3s is not None else None,
            float(f_score) if f_score is not None else None,
            float(risk) if np.isfinite(risk) else None,
            anchor, requested_at, digest,
        ))
    async with conn.transaction():
        await conn.execute("SELECT pg_advisory_xact_lock_shared($1::bigint)", GEOGRAPHY_LOCK)
        current = await conn.fetchval("SELECT value FROM geography_generation WHERE singleton")
        if current != generation:
            raise RuntimeError("Geography changed during scoring; retry weather refresh")
        await conn.execute("""CREATE TEMP TABLE weather_stage(
            id bigint PRIMARY KEY, rainfall real, forecast real, saturation real,
            grid_deg real, flood_q real, flood_score double precision,
            risk double precision, issued timestamptz, requested_at timestamptz, model_sha256 text
        ) ON COMMIT DROP""")
        await conn.copy_records_to_table("weather_stage", records=records)
        result = await conn.execute("""
            UPDATE road_segments r SET rainfall_mm_24h=w.rainfall,forecast_mm_24h=w.forecast,
              soil_saturation_index=w.saturation,weather_grid_deg=w.grid_deg,
              flood_discharge_m3s=w.flood_q,flood_hazard_score=w.flood_score,
              risk_score=w.risk,weather_at=w.issued,
              weather_requested_at=w.requested_at,hazard_model_sha256=w.model_sha256
            FROM weather_stage w WHERE r.id=w.id
              AND (r.weather_requested_at IS NULL OR r.weather_requested_at < w.requested_at)
        """)
    return int(result.rsplit(" ", 1)[-1])


async def run_weather(interval: int | None) -> None:
    while True:
        try:
            model, digest = await asyncio.to_thread(load_model_with_digest)
            conn = await asyncpg.connect(database_url(), timeout=15)
            try:
                LOG.info("Updated %s edges", await refresh(conn, model, digest))
            finally:
                await conn.close()
        except (asyncpg.PostgresError, OSError, TimeoutError, ValueError, RuntimeError, XGBoostError):
            if interval is None:
                raise
            LOG.exception("Weather refresh failed. Existing observations retain their timestamps.")
        if interval is None:
            return
        await asyncio.sleep(interval)


def main() -> None:
    parser = argparse.ArgumentParser(description="Train and refresh the NER hazard scoring model")
    parser.add_argument("command", choices=("train", "train-real", "refresh", "serve"))
    parser.add_argument("--interval", type=int, default=1800)
    args = parser.parse_args()
    if args.interval < 300:
        parser.error("--interval must be at least 300 seconds")
    logging.basicConfig(level=logging.INFO)
    if args.command == "train":
        train()
    elif args.command == "train-real":
        import json
        from pathlib import Path

        from .hazard_training import build_real_training_corpus, evaluate_and_train
        roads_path = DATA / "raw" / "ner_road_midpoints.json"
        if not roads_path.exists():
            roads_path = Path(__file__).resolve().parents[2] / "data" / "raw" / "ner_road_midpoints.json"
        roads = json.loads(roads_path.read_text(encoding="utf-8"))
        samples, meta = build_real_training_corpus(roads, bg_ratio=4, seed=42)
        report = evaluate_and_train(samples, meta)
        LOG.info("Trained real hazard model '%s' (chronological AUC=%.4f)",
                 report["selected_model"], report["selected_calibrated_chronological"]["roc_auc"])
    else:
        asyncio.run(run_weather(args.interval if args.command == "serve" else None))


if __name__ == "__main__":
    main()
