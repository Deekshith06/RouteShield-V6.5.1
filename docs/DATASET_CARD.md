# Dataset Card — RouteShield NER 8-State Geospatial Corpus

**Generated:** 2026-11-26  
**Region Pack:** `ner-all` (Bounds: `88.00°E–97.50°E`, `21.90°N–29.50°N`)  
**Covered States (8/8):** Arunachal Pradesh, Assam, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim, Tripura (plus the North Bengal NH-10/NH-27 Siliguri–Alipurduar connector linking Sikkim to Assam).

## 1. Provenance & SHA-256 Checksums

| Dataset Key | Source | License | Records (NER Scope) | SHA-256 |
|---|---|---|---|---|
| `geofabrik-north-eastern-zone` | `download.geofabrik.de/asia/india/north-eastern-zone-latest.osm.pbf` | ODbL 1.0 | 71,129 directed edges (combined), 9 turn restrictions, 2,024 facilities | `7e972778e6de429f613314ce19fe1ca3987cfd176dc05e920f1639a618074da4` |
| `geofabrik-eastern-zone` | `download.geofabrik.de/asia/india/eastern-zone-latest.osm.pbf` | ODbL 1.0 | North Bengal NH-10/NH-27 connector | `46f3e1888eb502d88d130351d1ef5f0a2a5595ae2c9892ae2de0159c4c16d078` |
| `Copernicus DEM GLO-30` | `copernicus-dem-30m.s3.amazonaws.com` (41+ 1°×1° COGs, EGM2008, ~30 m) | Copernicus Open License | 71,119 / 71,129 edges scored (`10` < 80% coverage left `NULL`) | Verified per-tile raster bounds & CRS (EPSG:4326) |
| `geoBoundaries-IND-ADM1` | `geoboundaries.org/api/current/gbOpen/IND/ADM1/` | CC BY 2.5 IN | 8 NER state polygons | `dd6318049544f0d13df2c66a53698e98be4f8b08c13916cce31933cf08dd4c40` |
| `geoBoundaries-IND-ADM2` | `geoboundaries.org/api/current/gbOpen/IND/ADM2/` | CC BY 2.5 IN | 123 NER district polygons | `f7d1fdc9f969f3d46866f9f10a5ea1a0f7c4e02bdc0e8cc32e390bbb7bf5d657` |
| `NASA-GLC-COOLR` | `data.nasa.gov/.../Global_Landslide_Catalog_Export_rows.csv` | Public Domain / NASA Open Data | **467** events inside 8 NER states (out of 11,033 global rows) | `2c4898899dd4f373c4320e121c5b655ebb5394d431fa42e57ec4828d07d48b04` |
| `Open-Meteo Forecast & Archive` | `api.open-meteo.com`, `archive-api.open-meteo.com`, `flood-api.open-meteo.com` | CC BY 4.0 | 0.25° gridded hourly rainfall, soil moisture, GloFAS discharge | Dynamic API with explicit `weather_grid_deg = 0.25` metadata |

## 2. Quality & Limitations
- **Presence-only landslide bias:** NASA COOLR records 467 reported events across the 8 NER states (predominantly near populated roads/towns); absence of a report does not confirm absence of landslides.
- **Coarse meteorological grid vs 30 m terrain:** Precipitation and GloFAS river discharge are resolved on a 0.25° grid (`weather_grid_deg=0.25`) and stored with explicit grid metadata rather than claiming 30 m rainfall measurements.
- **Unscored DEM gaps:** 10 edges with < 80% finite Copernicus DEM coverage remain `slope_deg = NULL` (never coerced to 0).
- **OSM tag completeness:** Turn restrictions (`9` relations), `maxweight`, and `maxheight` tags in rural NER are sparsely mapped on OSM; missing restrictions must not be interpreted as unrestricted bridges.
