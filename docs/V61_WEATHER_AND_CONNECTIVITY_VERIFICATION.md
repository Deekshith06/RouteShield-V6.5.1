# V6.1 Weather Integration, Above-the-Fold UX & Connectivity State Verification

## Above-the-Fold Placement (`RouteSheet.tsx`)
- Moved `renderCorridorWeather()` (`[data-testid="corridor-weather-panel"]`) directly beneath the `Route comparison` / `Active guidance` header in both Planning and Live Navigation views.
- Playwright verification (`09_route_weather_planning.png`) confirmed bounding box `y < 760` on desktop `1280x800` (`weatherAboveFold: true`, `weatherAttributed: true`), displaying `Open-Meteo Forecast API (CC BY 4.0) — indexed to checkpoint arrival ETAs` without requiring user scrolling.

## Connectivity Transitions & Offline Cache Behavior
- **Online -> Cold Offline (`OFFLINE`):** After killing FastAPI (`uvicorn`) and blocking `/api/*`, reloading with `offline: true` automatically shows `Offline` status pill, preserves cached weather with age badge (`Cached weather (1 min ago)` in `23_offline_cold_dark_verified.png` and `24_offline_assistant_queries.png`), and serves `get_weather_forecast` from cache in the Assistant.
- **Offline -> Online Recovery:** Restoring the backend restores `Online` state (`reconnectedOnline: true`, `25_reconnected_online_weather.png`) without clearing active route selections or local IndexedDB packs.
