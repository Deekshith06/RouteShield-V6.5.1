"""RouteShield V6 Live Checkpoint Weather Intelligence via Open-Meteo (CC BY 4.0) with bounded cache."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from math import isfinite, radians, sin, cos, asin, sqrt
from threading import Lock
from time import monotonic
from typing import Any

import httpx

LOG = logging.getLogger("routeshield.weather")

OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
WEATHER_LIVE_TTL_SEC = 900.0
WEATHER_STALE_MAX_SEC = 6 * 3600.0

WMO_WEATHER_LABELS: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle", 57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
}

_CACHE_LOCK = Lock()
_WEATHER_CACHE: dict[tuple[float, float, int], tuple[float, datetime, dict[str, Any]]] = {}


def _advisory_level(rain_mm: float | None, prob_pct: float | None, wind_kmh: float | None, vis_m: float | None, code: int | None) -> tuple[str, str]:
    if code in {82, 95, 96, 99} or (rain_mm is not None and rain_mm >= 12) or (vis_m is not None and vis_m < 400) or (wind_kmh is not None and wind_kmh >= 75):
        return ("severe", "Severe forecast conditions; check local warnings. This is not verified road closure information.")
    if (rain_mm is not None and rain_mm >= 3) or (prob_pct is not None and prob_pct >= 65) or (wind_kmh is not None and wind_kmh >= 45) or (vis_m is not None and vis_m < 1200) or code in {56,57,65,66,67,75,86}:
        return ("caution", "Adverse forecast conditions around expected arrival hour; check local warnings.")
    if any(v is None for v in (rain_mm, prob_pct, wind_kmh, vis_m, code)):
        return ("unknown", "Incomplete forecast; missing measurements do not establish safe conditions.")
    return ("clear", "No threshold exceeded in available forecast metrics; not a road safety guarantee.")


def _provider_coordinates_match(rec: Any, cp: dict[str, Any]) -> bool:
    # Conservative 25 km maximum grid displacement for the configured provider.
    # Reject coarser or unexpected grids rather than mislabeling their weather.
    if not isinstance(rec, dict):
        return False
    lat, lon = rec.get("latitude"), rec.get("longitude")
    if any(type(v) not in (int, float) or not isfinite(v) for v in (lat, lon)):
        return False
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return False
    a, b = radians(cp["lat"]), radians(lat)
    h = sin((a-b)/2)**2 + cos(a)*cos(b)*sin(radians(lon-cp["lon"])/2)**2
    return 6371*2*asin(min(1, sqrt(max(0,h)))) <= 25


def _select_hour_index(times_iso: list[str], target_dt: datetime) -> int | None:
    best_i = None
    best_diff = float("inf")
    for idx, ts in enumerate(times_iso):
        try:
            dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=UTC)
            diff = abs((dt - target_dt).total_seconds())
            if diff < best_diff:
                best_diff = diff
                best_i = idx
        except (ValueError, TypeError, AttributeError):
            continue
    return best_i if best_diff <= 1 else None


def _build_unavailable(label: str, lon: float, lat: float, eta_offset_sec: int, target_dt: datetime, reason: str) -> dict[str, Any]:
    return {
        "label": label,
        "lon": round(lon, 5),
        "lat": round(lat, 5),
        "eta_offset_sec": eta_offset_sec,
        "forecast_for_iso": target_dt.isoformat(),
        "issued_at_iso": None,
        "freshness": "unavailable",
        "source": "Open-Meteo (CC BY 4.0) unavailable",
        "temperature_c": None,
        "precipitation_mm": None,
        "precipitation_probability_pct": None,
        "wind_speed_kmh": None,
        "visibility_m": None,
        "weather_code": None,
        "condition_label": f"Weather unavailable ({reason})",
        "advisory_level": "unknown",
        "advisory_note": "Offline or upstream weather timeout; fallback safely to downloaded hazard weights.",
    }


async def fetch_corridor_weather(
    checkpoints: list[dict[str, Any]],
    *,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Fetch ETA-indexed hourly forecasts from Open-Meteo with explicit live/cached/unavailable status."""
    now_dt = datetime.now(UTC)
    now_mono = monotonic()
    results: list[dict[str, Any]] = []
    any_live = False
    any_cached = False
    pending: list[tuple[int, dict[str, Any], datetime, tuple[float, float, int]]] = []

    for idx, cp in enumerate(checkpoints[:8]):
        lon = float(cp["lon"])
        lat = float(cp["lat"])
        label = str(cp.get("label") or f"Checkpoint {idx + 1}")[:80]
        eta_offset = max(0, min(72 * 3600, int(cp.get("eta_offset_sec") or 0)))
        target_dt = (now_dt + timedelta(seconds=eta_offset)).replace(minute=0, second=0, microsecond=0)
        hour_bucket = int(target_dt.timestamp() // 3600)
        key = (round(lon, 5), round(lat, 5), hour_bucket)

        with _CACHE_LOCK:
            cached_entry = _WEATHER_CACHE.get(key)
        if cached_entry and not force_refresh and (now_mono - cached_entry[0]) <= WEATHER_LIVE_TTL_SEC:
            out = {**cached_entry[2], "label": label, "eta_offset_sec": eta_offset, "freshness": "cached"}
            any_cached = True
            results.append(out)
        else:
            results.append({})
            pending.append((idx, {"label": label, "lon": lon, "lat": lat, "eta_offset_sec": eta_offset}, target_dt, key))

    if pending:
        lats = ",".join(str(round(item[1]["lat"], 4)) for item in pending)
        lons = ",".join(str(round(item[1]["lon"], 4)) for item in pending)
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                resp = await client.get(
                    OPEN_METEO_FORECAST_URL,
                    params={
                        "latitude": lats,
                        "longitude": lons,
                        "hourly": "temperature_2m,precipitation,precipitation_probability,wind_speed_10m,visibility,weather_code",
                        "forecast_days": 4,
                        "timezone": "UTC",
                    },
                )
                resp.raise_for_status()
                raw = resp.json()
                records = raw if isinstance(raw, list) else [raw]
                if len(records) != len(pending):
                    raise ValueError(f"Expected {len(pending)} weather records, got {len(records)}")

                for (orig_idx, cp, target_dt, key), rec in zip(pending, records, strict=True):
                    if not _provider_coordinates_match(rec, cp):
                        results[orig_idx] = _build_unavailable(cp["label"], cp["lon"], cp["lat"], cp["eta_offset_sec"], target_dt, "provider coordinates missing or mismatched")
                        continue
                    hourly = rec.get("hourly") if isinstance(rec, dict) else None
                    times = hourly.get("time") if isinstance(hourly, dict) else None
                    if not isinstance(times, list) or not times:
                        results[orig_idx] = _build_unavailable(cp["label"], cp["lon"], cp["lat"], cp["eta_offset_sec"], target_dt, "empty forecast")
                        continue
                    h_idx = _select_hour_index(times, target_dt)
                    if h_idx is None:
                        results[orig_idx] = _build_unavailable(cp["label"], cp["lon"], cp["lat"], cp["eta_offset_sec"], target_dt, "forecast hour unavailable")
                        continue
                    def _pick(field: str, low: float, high: float) -> float | None:
                        arr = hourly.get(field)
                        if isinstance(arr, list) and h_idx < len(arr):
                            value = arr[h_idx]
                            if type(value) in (int, float) and isfinite(value) and low <= value <= high:
                                return float(value)
                        return None

                    temp_c = _pick("temperature_2m", -100, 100)
                    rain_mm = _pick("precipitation", 0, 10000)
                    prob_pct = _pick("precipitation_probability", 0, 100)
                    wind_kmh = _pick("wind_speed_10m", 0, 1000)
                    vis_m = _pick("visibility", 0, 1000000)
                    w_code_f = _pick("weather_code", 0, 99)
                    w_code = int(w_code_f) if w_code_f in WMO_WEATHER_LABELS else None
                    adv_lvl, adv_note = _advisory_level(rain_mm, prob_pct, wind_kmh, vis_m, w_code)
                    if all(v is None for v in (temp_c,rain_mm,prob_pct,wind_kmh,vis_m,w_code)):
                        results[orig_idx] = _build_unavailable(cp["label"], cp["lon"], cp["lat"], cp["eta_offset_sec"], target_dt, "no valid measurements")
                        continue

                    item = {
                        "label": cp["label"],
                        "lon": round(cp["lon"], 5),
                        "lat": round(cp["lat"], 5),
                        "eta_offset_sec": cp["eta_offset_sec"],
                        "forecast_for_iso": target_dt.isoformat(),
                        "issued_at_iso": now_dt.isoformat(),
                        "freshness": "live",
                        "source": f"Open-Meteo (CC BY 4.0), grid {rec['latitude']:.4f}, {rec['longitude']:.4f}",
                        "temperature_c": round(temp_c, 1) if temp_c is not None else None,
                        "precipitation_mm": round(rain_mm, 2) if rain_mm is not None else None,
                        "precipitation_probability_pct": round(prob_pct) if prob_pct is not None else None,
                        "wind_speed_kmh": round(wind_kmh, 1) if wind_kmh is not None else None,
                        "visibility_m": int(round(vis_m)) if vis_m is not None else None,
                        "weather_code": w_code,
                        "condition_label": WMO_WEATHER_LABELS.get(w_code if w_code is not None else -1, "Conditions unavailable"),
                        "advisory_level": adv_lvl,
                        "advisory_note": adv_note,
                    }
                    with _CACHE_LOCK:
                        _WEATHER_CACHE[key] = (now_mono, now_dt, item)
                        if len(_WEATHER_CACHE) > 512:
                            oldest = min(_WEATHER_CACHE, key=lambda k: _WEATHER_CACHE[k][0])
                            del _WEATHER_CACHE[oldest]
                    results[orig_idx] = item
                    any_live = True
        except Exception as exc:
            LOG.warning("Open-Meteo corridor weather request failed cleanly: %s", exc)
            for orig_idx, cp, target_dt, key in pending:
                if results[orig_idx]:
                    continue
                with _CACHE_LOCK:
                    stale = _WEATHER_CACHE.get(key)
                if stale and (now_mono - stale[0]) <= WEATHER_STALE_MAX_SEC:
                    results[orig_idx] = {**stale[2], "label": cp["label"], "eta_offset_sec": cp["eta_offset_sec"], "freshness": "cached"}
                    any_cached = True
                else:
                    results[orig_idx] = _build_unavailable(cp["label"], cp["lon"], cp["lat"], cp["eta_offset_sec"], target_dt, "provider unreachable")

    overall_freshness = "live" if any_live and not any_cached else ("cached" if any_cached else "unavailable")
    if any_live and any_cached:
        overall_freshness = "live_and_cached"
    return {
        "provider": "Open-Meteo Forecast API (CC BY 4.0)",
        "imd_gateway_configured": False,
        "imd_note": "IMD Mausam API requires institutional IP whitelisting and JWT registration; Open-Meteo hourly forecast is used.",
        "generated_at_iso": now_dt.isoformat(),
        "freshness": overall_freshness,
        "checkpoints": results,
    }
