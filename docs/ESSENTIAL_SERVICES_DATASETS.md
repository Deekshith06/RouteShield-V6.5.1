# Verified NER Essential Services Datasets

## Pipeline & Provenance
[`backend/ner/essential_services.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/essential_services.py) and [`backend/scripts/build_essential_services.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/scripts/build_essential_services.py) extract real mapped nodes and ways from the official Geofabrik OpenStreetMap PBF extracts (`north-eastern-zone-latest.osm.pbf` + `eastern-zone-latest.osm.pbf` clipped strictly to the 8 NER states + Siliguri/North Bengal connector polygon, **ODbL 1.0**) using `osmium.FileProcessor` with C++-level `KeyFilter`, deduplicated across overlapping PBF boundaries via `seen_place_ids` and PostGIS `ON CONFLICT (place_id) DO NOTHING`.

No fake hospitals, synthetic phone numbers, or fabricated coordinates are ever generated. Unmapped phone numbers or opening hours remain explicitly `null` (`"Phone not recorded"` in UI).

## Observed Verified Counts (`data/v5/ner_places_manifest.json`)
- **Total Verified Facilities:** `11,267`
- **With OSM-tagged Phone Number:** `561` (`phone_verified_type = osm_facility_tag`)
- **With Opening Hours:** `296`
- **With Local/Multilingual Name (`name:*`):** `600`
- **Deliverables Generated & Checksummed:**
  - `data/v5/ner_places_v5.sqlite`: `7,376,896` bytes (`7.04 MiB`, SQLite FTS5 + R*Tree), SHA-256 `9113806436e26fa1da2632b14d68e021b856211d40e8257f9148004d7d6b81f6`
  - `data/v5/ner_essential_services.json`: `7,553,256` bytes (`7.20 MiB`), SHA-256 `af237d6f1b644928c8166dac639c775ee09eabeb160c8a8c4681129dc915cae7`
  - PostGIS table `essential_services` (`006_v5_essential_services.sql`): `11,267` rows indexed cleanly.

| Category / State Breakdown | Count | Subcategories Included |
|---|---:|---|
| Healthcare | `3,851` | `clinic` (`3,206`), `pharmacy` (`447`), `doctors` (`161`), `diagnostic` (`34`), `blood_bank` (`3`) |
| Food & Stay | `3,653` | `restaurant` (`1,191`), `hotel` (`885`), `fast_food` (`410`), `cafe` (`363`), `guest_house` (`289`), `toilets` (`168`), `hostel` (`166`), `camp_site` (`90`), `drinking_water` (`68`), `motel` (`23`) |
| Emergency | `1,189` | `hospital` (`880`), `police` (`269`), `fire_station` (`40`) |
| Vehicle Services | `1,185` | `fuel` (`598`), `parking` (`307`), `motorcycle_repair` (`96`), `car_repair` (`91`), `tyres` (`85`), `charging_station` (`8`) |
| Transport Hubs | `790` | `bus_station` (`509`), `railway_station` (`139`), `warehouse` (`91`), `aerodrome` (`51`) |
| Civic Landmarks | `594` | `town` (`373`), `community_centre` (`109`), `townhall` (`48`), `city` (`37`), `courthouse` (`27`) |
| Communication (PCO/SOS) | `5` | `telephone` (`3`), `emergency_phone` (`2`) |

**By State:** Assam (`4,827`), Sikkim (`1,449`), Connector/Border (`1,344`), Meghalaya (`966`), Manipur (`605`), Arunachal Pradesh (`595`), Nagaland (`590`), Mizoram (`524`), Tripura (`367`).
