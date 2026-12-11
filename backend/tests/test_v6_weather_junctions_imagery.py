"""V6 Backend Tests: Corridor Weather Forecast, OSM Junctions, Licensed Imagery Audit & Path Guards."""

from __future__ import annotations

import sys
from datetime import datetime, timezone
from pathlib import Path
from time import monotonic
from unittest.mock import patch

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from ner import weather_service  # noqa: E402
from ner.main import app  # noqa: E402


def test_corridor_weather_eta_indexing_cache_and_outage_honesty():
    weather_service._WEATHER_CACHE.clear()
    now_hour = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    h0 = now_hour.strftime("%Y-%m-%dT%H:00")
    h1_dt = datetime.fromtimestamp(now_hour.timestamp() + 3600, tz=timezone.utc)
    h2_dt = datetime.fromtimestamp(now_hour.timestamp() + 7200, tz=timezone.utc)
    h1 = h1_dt.strftime("%Y-%m-%dT%H:00")
    h2 = h2_dt.strftime("%Y-%m-%dT%H:00")

    mock_records = [
        {
            "hourly": {
                "time": [h0, h1, h2],
                "temperature_2m": [21.5, 20.0, 19.5],
                "precipitation": [0.0, 0.2, 0.0],
                "precipitation_probability": [10, 20, 15],
                "wind_speed_10m": [6.5, 8.0, 9.0],
                "visibility": [15000, 14000, 15000],
                "weather_code": [1, 2, 1],
            }
        },
        {
            "hourly": {
                "time": [h0, h1, h2],
                "temperature_2m": [16.0, 15.0, 14.2],
                "precipitation": [0.4, 2.2, 5.8],
                "precipitation_probability": [30, 60, 88],
                "wind_speed_10m": [11.0, 18.0, 28.4],
                "visibility": [9000, 4500, 1800],
                "weather_code": [2, 61, 95],
            }
        },
    ]

    mock_records[0].update(latitude=26.1445,longitude=91.7458)
    mock_records[1].update(latitude=25.5788,longitude=91.8933)
    calls = {"count": 0}

    class _FakeResp:
        status_code = 200

        def raise_for_status(self):
            return None

        def json(self):
            return mock_records

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None):
            calls["count"] += 1
            return _FakeResp()

    req_body = {
        "checkpoints": [
            {"label": "Guwahati", "lon": 91.7458, "lat": 26.1445, "eta_offset_sec": 0},
            {"label": "Shillong", "lon": 91.8933, "lat": 25.5788, "eta_offset_sec": 7200},
        ],
        "force_refresh": False,
    }

    with TestClient(app) as client:
        with patch("ner.weather_service.httpx.AsyncClient", _FakeAsyncClient):
            r1 = client.post("/api/v1/weather/corridor", json=req_body)
            assert r1.status_code == 200
            d1 = r1.json()
            assert d1["freshness"] == "live"
            assert "Open-Meteo" in d1["provider"]
            assert len(d1["checkpoints"]) == 2
            assert d1["checkpoints"][0]["temperature_c"] == 21.5
            assert d1["checkpoints"][1]["temperature_c"] == 14.2
            assert d1["checkpoints"][1]["precipitation_mm"] == 5.8
            assert calls["count"] == 1

            # Second call within live TTL hits in-memory cache cleanly (no extra upstream call)
            r2 = client.post("/api/v1/weather/corridor", json=req_body)
            assert r2.status_code == 200
            assert r2.json()["freshness"] == "cached"
            assert calls["count"] == 1

        # Expire warm TTL so upstream is queried, then fail upstream -> falls back cleanly to stale cached entry
        expired_mono = monotonic() - (weather_service.WEATHER_LIVE_TTL_SEC + 15.0)
        for k in list(weather_service._WEATHER_CACHE.keys()):
            _old_m, dt_issued, item = weather_service._WEATHER_CACHE[k]
            weather_service._WEATHER_CACHE[k] = (expired_mono, dt_issued, item)

        class _BrokenAsyncClient(_FakeAsyncClient):
            async def get(self, url, params=None):
                raise RuntimeError("Upstream timeout")

        with patch("ner.weather_service.httpx.AsyncClient", _BrokenAsyncClient):
            r3 = client.post("/api/v1/weather/corridor", json=req_body)
            assert r3.status_code == 200
            d3 = r3.json()
            assert d3["freshness"] == "cached"
            assert d3["checkpoints"][0]["temperature_c"] == 21.5

            # Cold outage with cleared cache -> NEVER fabricates metrics
            weather_service._WEATHER_CACHE.clear()
            r4 = client.post("/api/v1/weather/corridor", json=req_body)
            assert r4.status_code == 200
            d4 = r4.json()
            assert d4["freshness"] == "unavailable"
            assert d4["checkpoints"][0]["temperature_c"] is None
            assert d4["checkpoints"][0]["precipitation_mm"] is None


def test_offline_junctions_and_imagery_endpoints_and_path_traversal_guard():
    with TestClient(app) as client:
        r_junc = client.get("/api/v1/offline-junctions")
        assert r_junc.status_code == 200
        j_data = r_junc.json()
        assert j_data["total_junctions"] >= 800
        controls = {item["control_type"] for item in j_data["junctions"]}
        assert "traffic_signals" in controls
        assert "roundabout" in controls

        r_img = client.get("/api/v1/offline-imagery")
        assert r_img.status_code == 200
        i_data = r_img.json()
        assert i_data["total_maneuvers_inspected"] >= 30
        assert i_data["maneuvers_with_licensed_offline_imagery"] == 0

        for bad_path in ("../etc/passwd", "..%2F..%2Fbackend/ner/main.py", "nonexistent_photo.jpg"):
            r_file = client.get(f"/api/v1/offline-imagery/file/{bad_path}")
            assert r_file.status_code in (400, 403, 404)
