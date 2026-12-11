# V6 Real OSM Junction Controls & Topology Diagrams

## 1. Genuine OSM PBF Extraction
[`scripts/build_v6_junctions_and_imagery.py`](../scripts/build_v6_junctions_and_imagery.py) parsed [`data/raw/north-eastern-zone-latest.osm.pbf`](../data/raw/north-eastern-zone-latest.osm.pbf) (`105M`) and [`data/raw/eastern-zone-latest.osm.pbf`](../data/raw/eastern-zone-latest.osm.pbf) (`236M`) to produce [`data/v5/ner_junctions_v6.json`](../data/v5/ner_junctions_v6.json):

- **Total Extracted Control Nodes:** `882` real OpenStreetMap junction control points across the NER bounds (`88.0E–97.5E, 21.8N–29.5N`):
  - `231` `traffic_signals`
  - `407` `roundabout` (`mini_roundabout` / `junction=roundabout`)
  - `195` `marked_crossing` (`highway=crossing`)
  - `30` `highway_exit` (`motorway_junction`)
  - `19` `stop` (`highway=stop`)
- Also extracts OSM `turn:lanes`, `destination`, `destination:ref`, and `maxspeed` way tags (`up to 8,000` way metadata records) without guessing unmapped lanes or unmapped signals.

## 2. Maneuver Matching, Rendering & Offline Sync
- Backend serves `GET /api/v1/offline-junctions` in [`backend/ner/main.py`](../backend/ner/main.py).
- [`frontend/src/weatherClient.ts`](../frontend/src/weatherClient.ts) syncs and persists verified junctions in `localStorage` (`routeshield_offline_junctions_v6`), triggered automatically on online polling in `AppContext.tsx` and during offline package downloads in [`frontend/src/offlineStorage.ts`](../frontend/src/offlineStorage.ts).
- `TurnNavigator.attachJunctionAndImageryMetadata(...)` spatially matches junctions within `90 m` of each maneuver point and populates `TurnStep.{trafficControl, turnLanes, destinationSign, verifiedPhoto}`.
- [`frontend/src/components/JunctionDiagramSvg.tsx`](../frontend/src/components/JunctionDiagramSvg.tsx) renders an immediate vector topology diagram with an explicit red/amber/green signal pill when `trafficControl === 'traffic_signals'`, `STOP` badge when `trafficControl === 'stop'`, and verified lane string caption, serving as primary guidance whenever street photos are absent.
