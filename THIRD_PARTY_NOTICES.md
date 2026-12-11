# Third-Party Software & Data Notices — RouteShield NER

## 1. Source License Boundary

All original RouteShield NER source code (backend Python modules, frontend React/TypeScript PWA, Android Kotlin companion, scripts, and infrastructure configs) is licensed under the **Apache License, Version 2.0** ([`LICENSE`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/LICENSE)).

## 2. Geospatial & Meteorological Data Attribution

Required dataset attributions and upstream restrictions (OSM ODbL 1.0, geoBoundaries CC BY 4.0, Copernicus DEM GLO-30, Copernicus ERA5 CC BY 4.0, NASA COOLR CC0, and Open-Meteo non-commercial/commercial API terms) are specified in [`DATA_LICENSES.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/DATA_LICENSES.md) and [`ATTRIBUTION.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ATTRIBUTION.md).

## 3. Core Open-Source Libraries & Dependencies

Full per-package software inventory (Python PyPI + Node npm packages, PURLs, and versions) is emitted dynamically at runtime via `GET /api/v1/system/sbom` (CycloneDX 1.5) and captured in [`docs/SBOM.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/SBOM.json). Key dependencies include:

- **Backend Python:** FastAPI (MIT), Uvicorn (BSD-3-Clause), Starlette (BSD-3-Clause), Pydantic (MIT), asyncpg (Apache-2.0), Shapely (BSD-3-Clause), Rasterio (BSD-3-Clause), PyProj (MIT), PyOsmium (BSD-2-Clause), NetworkX (BSD-3-Clause), scikit-learn (BSD-3-Clause), XGBoost (Apache-2.0), skops (MIT), Mapbox Vector Tile (MIT), Pillow (HPND).
- **Frontend Web / PWA:** React (MIT), MapLibre GL JS (BSD-3-Clause), react-map-gl (MIT), Dexie (Apache-2.0), Workbox (MIT), Tailwind CSS (MIT), Radix UI Slot (MIT), Lucide Icons (ISC).
- **Infrastructure & Database:** PostgreSQL 16 (PostgreSQL License), PostGIS (GPL-2.0+, database engine extension), pgRouting (GPL-2.0+, database engine extension), Caddy (Apache-2.0).
- **Android GNSS Companion:** AndroidX Core/AppCompat & Google Material Components (Apache-2.0), JUnit 4 (EPL-1.0), `org.json` (JSON License / cleanroom Java).
