# V6 Corridor ETA-Indexed Weather Intelligence

## 1. External API Selection, Attribution & Policy Constraints
- **Primary Live Provider:** [Open-Meteo Forecast API](https://api.open-meteo.com/v1/forecast) (`hourly=temperature_2m,precipitation,precipitation_probability,wind_speed_10m,visibility,weather_code`, `forecast_days=3`, `timezone=UTC`), compliant with Open-Meteo non-commercial/public research CC BY 4.0 terms with explicit UI attribution (`Open-Meteo Forecast API (CC BY 4.0)`).
- **IMD Mausam Gateway Status:** Documented in [`backend/ner/weather_service.py`](../backend/ner/weather_service.py) — public institutional IMD API endpoints require IP whitelisting and JWT credentials and remain disabled unless enterprise credentials are provisioned; no fabricated IMD scraping is performed.

## 2. Backend Endpoint & Caching
- Implemented in [`backend/ner/weather_service.py`](../backend/ner/weather_service.py) and exposed at `POST /api/v1/weather/corridor` in [`backend/ner/main.py`](../backend/ner/main.py).
- **ETA Hour Indexing:** Each checkpoint (`lon`, `lat`, `eta_offset_sec` capped to 72h) selects the closest hourly forecast bucket at `now_utc + eta_offset_sec` via `_select_hour_index`.
- **Two-Tier Cache & Honest Degradation:**
  - Warm cache (`WEATHER_LIVE_TTL_SEC = 900.0` s = 15 min) keyed by `(round(lon, 2), round(lat, 2), hour_bucket)`.
  - Stale outage fallback up to `WEATHER_STALE_MAX_SEC = 21600.0` s (6 hours) tagged `"freshness": "cached"`.
  - Cold miss / upstream timeout returns `freshness: "unavailable"` with `null` numeric weather fields — **zero fabricated precipitation, wind, or temperatures**.

## 3. Frontend & Assistant Integration
- [`frontend/src/weatherClient.ts`](../frontend/src/weatherClient.ts) mirrors weather checkpoints in browser `localStorage` (`routeshield_corridor_weather_v6`, max 6h stale window) and labels stale reads `Cached (X min ago)` cleanly in [`frontend/src/components/RouteSheet.tsx`](../frontend/src/components/RouteSheet.tsx).
- `get_weather_forecast` tool in [`frontend/src/assistantTools.ts`](../frontend/src/assistantTools.ts) answers natural-language corridor rainfall/wind queries strictly from verified live or cached `CorridorWeatherResponse` records.
