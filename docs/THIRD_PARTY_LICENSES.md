# Third-Party Licenses & Data Provenance

| Component / Source | License / Terms | Usage Notes |
|---|---|---|
| OpenStreetMap / Geofabrik | ODbL 1.0 | Attribution `© OpenStreetMap contributors` required; bulk tile scraping prohibited; self-hosted PostGIS MVT & Geofabrik extracts permitted |
| geoBoundaries IND ADM1/ADM2 | CC BY 4.0 | Attribution required (`www.geoboundaries.org`) |
| Open-Meteo API | CC BY 4.0 (non-commercial / open access) | Hourly forecast & historical weather |
| NASA SRTMGL1 (via OpenTopography) | Public Domain / NASA | Requires free OpenTopography API key if fetched via API |
| Backend Python stack (FastAPI, Pydantic, asyncpg, NetworkX, OSMnx, Shapely, XGBoost, Scikit-learn, Rasterio, Pillow) | MIT / BSD-3-Clause / Apache-2.0 / HPND | Verified via `requirements.txt` |
| Frontend JS stack (React, Vite, MapLibre GL JS, Dexie, Workbox, Tailwind, Vitest, Playwright, fast-check, axe-core) | MIT / BSD-3-Clause / Apache-2.0 | Verified via `package.json` |
