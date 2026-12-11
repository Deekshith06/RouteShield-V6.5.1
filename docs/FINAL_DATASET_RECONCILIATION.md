# RouteShield NER — Final Geographic Dataset Reconciliation Report (Section 3)

**Audit Date:** 2026-11-27  
**Branch:** `dev/public-release`  
**Database Verification Instance:** `routeshield-test-pg` (`ner_fresh`, PostgreSQL 16 + PostGIS + pgRouting)

---

## 1. Root Cause of the `106,067` vs `71,129` Edge & `133` vs `12` Turn Restriction Discrepancy

| Run / Mode | Geometric Clipping Filter | Directed Edges | Turn Restrictions (`node` + `way`) | Logistics Facilities | Explanation |
|---|---|---|---|---|---|
| Ad-hoc PBF Bounding-Box Call (`box(*NER_FULL_BOUNDS)`) | Axis-aligned rectangle `[88.0, 21.9, 97.5, 29.5]` | `106,067` | `133` (`37` node, `96` way) | — | Included extra-territorial road geometry across Bangladesh, Bhutan, Myanmar, and wider West Bengal outside NER |
| **Canonical Production Ingest (`ingest_ner_geodata --region ner-all`)** | **`union_all([8 NER geoBoundaries ADM1 polygons, North Bengal connector box(88.20, 26.20, 89.90, 27.15)])`** | **`71,129`** | **`12` (`9` node-via + `3` way-via)** | **`2,024`** | Exact clipped `ner-all` network (verified independently via PBF extraction AND live PostGIS ingest) |

Prior to final launch qualification, `ner_fresh` still held `9` pre-`PUBLIC-006` node-via turn restrictions and `10` boundary edges (`slope_deg = NULL`) where Copernicus GLO-30 1°×1° COG tiles (`[x - 0.5px .. x + 1 - 0.5px]`) missed points lying within half a pixel (`0.0001°–0.0007°`) of integer tile boundaries, alongside a stale `ner_restored` database and an un-exercised `r.line` (`wkb`) bug in `export_road_midpoints`.

---

## 2. Remediations & Live Database Parity Verification

1. **Copernicus Half-Pixel DEM Boundary Fallback (`backend/ner/ingest_ner_geodata.py`):** Added `_candidate_tiles_for_point` (`DEM_BOUNDARY_EPS = 0.001°`) in `_sample_dem` so samples landing within half a pixel of integer tile edges cleanly fall back to the adjacent overlapping COG tile.
2. **Deterministic Midpoint Export Fix (`backend/ner/ingest_ner_geodata.py`):** Fixed `export_road_midpoints` (`from_wkb(r.wkb).interpolate(0.5, normalized=True)`) and regenerated all `8,000` stratified NER road midpoints in `data/raw/ner_road_midpoints.json`.
3. **Resilient Open-Meteo Retry/Backoff (`backend/ner/ml_hazard_model.py`):** Added `_get_with_retry` + inter-batch throttling across `grid_weather` and `grid_flood` so `419/419` weather cells and `419/419` GloFAS flood cells completed without HTTP `429` gaps.
4. **Database Hygiene:** Dropped stale `ner_restored`, applied migration `005`, re-ingested `ner_fresh` (`--region ner-all --dem-provider local --export-midpoints`), refreshed live weather/hazard scores, and re-verified `scripts/backup_and_restore.sh`.

| Verified Sub-System (`ner-all` Canonical Generation) | Count / Metric | Parity Status |
|---|---|---|
| PostgreSQL `road_segments` | **`71,129` directed edges**, `0` invalid/empty geometries | **100% Matched** |
| Copernicus 30m DEM Terrain Coverage | **`71,129 / 71,129` (`100.0%`)** elevation & slope scored (`min_cov = 1.0`) | **100% Matched** |
| Open-Meteo Weather & GloFAS Hazard Inference | **`71,129 / 71,129` (`100.0%`)** `risk_score` & `flood_hazard_score` (`419/419` grid cells) | **100% Matched** |
| PostGIS `turn_restrictions` | **`12` (`9` `via_kind='node'`, `3` `via_kind='way'`)** | **100% Matched** |
| PostGIS `districts` (`geoBoundaries ADM2`, `8` NER states) | **`123` districts** (`6,599` North Bengal corridor edges & `164` border sliver edges have `district_id = NULL` outside the 8 states) | **Explained & Verified** |
| PostGIS `logistics_facilities` / `historical_landslides` | **`2,024` facilities** / **`467` NASA COOLR events** | **100% Matched** |
| Vector Tile Endpoint & Districts GeoJSON Boundary API | `/api/v1/tiles/{z}/{x}/{y}.pbf` (zoom 5–10) & `/api/v1/boundaries/districts` (`123` features) | **100% Matched** |
| Backup & Isolated Restore (`scripts/backup_and_restore.sh`) | `49,306,215`-byte custom dump -> restored **`71,129` edges, `12` restrictions, migration v5, `invalid_geom=0`**; corrupt dump rejected non-zero | **100% Verified** |
