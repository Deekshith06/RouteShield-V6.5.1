# Research & Citation Register

Only verified, directly inspected open datasets, standards, and software foundations used in RouteShield NER are listed here.

| Ref | Source / Standard | License / Access | Verified Role in RouteShield NER |
|---|---|---|---|
| **[R1]** | OpenStreetMap (via Geofabrik `north-eastern-zone` & `eastern-zone` PBF extracts) | ODbL 1.0 | Directed road graph (`71,129` edges across 8 NER states + NH-10/NH-27 connector), `9` turn restrictions, `2,024` hospitals/depots/fuel facilities. |
| **[R2]** | Copernicus DEM GLO-30 (ESA / Airbus on AWS Open Data `copernicus-dem-30m.s3.amazonaws.com`) | Copernicus WorldDEM-30 Free License | 30m elevation, slope degree, and local relief per road edge (`71,119/71,129` scored; NaN preserved where `<80%` coverage). |
| **[R3]** | NASA Global Landslide Catalog (COOLR `nasa_glc_coolr.csv`, SHA-256 verified) | Public Domain / NASA Open Data | `467` verified historical landslide events in NER (`2007-04-11` to `2017-07-12`) used for chronological & spatial validation. |
| **[R4]** | Open-Meteo Archive (ERA5 Reanalysis), Forecast & GloFAS Flood API | CC BY 4.0 | Historical daily precipitation (`119` grid cells for training) + live 419-cell weather (`past_days=7`) & river discharge (`flood_hazard_score`). |
| **[R5]** | geoBoundaries IND ADM1 / ADM2 GeoJSON (DataMeet / Open Data) | CC BY 2.5 IN / CC BY 4.0 | State & district administrative boundaries covering all 8 NER states (`123` districts). |
| **[R6]** | PostGIS 3.7 & pgRouting 4.0.2 on PostgreSQL 16 | GPL-2.0 / PostgreSQL License | Spatial indexing, vector tile emission (`ST_TileEnvelope`), effective closure views, least-privilege roles. |
| **[R7]** | UN Sustainable Development Goals (`SDG 9`, `SDG 11`, `SDG 13`, emergency `SDG 3`) | UN Framework | Project alignment for climate-resilient hill-road infrastructure, disaster risk mitigation, and essential medical/food/fuel logistics. |
