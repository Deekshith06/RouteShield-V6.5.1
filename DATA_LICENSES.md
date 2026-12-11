# Data Licenses & Attribution Matrix — RouteShield NER

RouteShield NER cleanly separates **source code licensing** ([`LICENSE`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/LICENSE), Apache-2.0) from **upstream geospatial and meteorological datasets** documented below.

| Dataset / Service | Upstream Source | Verified License / Terms | Mandatory Attribution & Commercial Notes |
|---|---|---|---|
| **OpenStreetMap / Geofabrik NER Extracts** | OpenStreetMap Foundation / Geofabrik (`north-eastern-zone`, `eastern-zone`) | **ODbL 1.0** (Open Database License) | Credit **`© OpenStreetMap contributors (ODbL 1.0)`**. Publicly redistributed derivative OSM databases must remain under ODbL 1.0. |
| **Copernicus DEM GLO-30** | European Union / ESA / DLR / Airbus | **Copernicus DEM License** (Free, full & open access) | Mandatory notice: **`© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.`** |
| **Copernicus ERA5 Reanalysis** | Copernicus Climate Change Service (C3S / ECMWF) via Open-Meteo Historical API | **CC BY 4.0** (Creative Commons Attribution 4.0 International) | Credit Copernicus C3S / ECMWF; do not imply endorsement by the EU or ECMWF. |
| **Open-Meteo Forecast & GloFAS Flood API** | Open-Meteo | Data: **CC BY 4.0**; Server code: **AGPL-3.0**; Hosted API: **Non-commercial free tier** | Free hosted API is restricted to **non-commercial use** (<=10,000 calls/day). Commercial deployments require an Open-Meteo commercial subscription. |
| **geoBoundaries IND ADM1 & ADM2** | William & Mary geoLab (`geoboundaries.org`) | **CC BY 4.0** *(Harmonized from prior inconsistent `CC BY 2.5 IN` note)* | Credit **geoBoundaries (`www.geoboundaries.org`) — CC BY 4.0**. |
| **NASA COOLR / GLC Landslide Catalog** | NASA Goddard Space Flight Center (`pmm.nasa.gov`) | **CC0 / Public Domain** (NASA Open Data) | Legally waived under CC0; academic citation to NASA COOLR / Kirschbaum et al. recommended. |

> **Audit Correction (`PUBLIC-016`):** Earlier code (`ingest_ner_geodata.py` and `regions.py`) declared `geoBoundaries` as `CC BY 2.5 IN` while `docs/THIRD_PARTY_LICENSES.md` listed `CC BY 4.0`. Upstream verification confirmed geoBoundaries `gbOpen` is licensed under **CC BY 4.0**, and all code/lineage records have been harmonized.
