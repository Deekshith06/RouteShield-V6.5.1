# Intelligent Maneuver Generation & Junction Consolidation

## Topology & Edge Metadata Upgrades
- **Backend ([`routing_engine.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/routing_engine.py), [`main.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/main.py)):** Added verified OSM `highway_type`, `oneway`, `bridge`, `tunnel`, `length_m`, `speed_kmh`, and `junction_bearings` onto `/api/v1/route` GeoJSON features and appended slots `[20..22]` (`highway_type`, `bridge`, `tunnel`) to `/api/v1/offline-graph` `PackedEdge` tuples without breaking existing SHA-256 canonical graph quantization (`canonical_graph_bytes`).
- **Frontend ([`offlineRouter.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineRouter.ts), [`turnByTurn.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/turnByTurn.ts)):** Added `geojsonFeaturesToOfflineEdges()` and upgraded `buildTurnSteps()` to accept `OfflineGraphIndex` for full intersecting-branch degree and bearing inspection at every traversed junction node.

## Contraction & Instruction Rules
1. **Consecutive Corridor Merge (`!transition.shouldSplit`):** Short consecutive segments with compatible road names/refs, no intermediate multi-branch intersection decision point (`branches.outgoingCount <= 1` and matching corridor bearing within `32 deg`), and matching `bridge`/`tunnel` flags are merged into one maneuver step instead of emitting per-edge spam.
2. **Guwahati -> Imphal Observed Consolidation:** Reduced **451** raw graph edges along the `467.7 km` Guwahati-Dimapur-Kohima-Imphal corridor down to **125** consolidated maneuver steps (`Step 1 of 125: Head toward corridor on Lokhra-Lalganesh Road, 4.3 km`), with zero repeated `"Unnamed NER road"` strings (`formatManeuverInstruction` uses descriptive unnamed corridor phrasing like `"Continue straight through the junction"`).
3. **19 Supported Verified `ManeuverKind`s:**
   `depart`, `continue_straight`, `turn_left`, `turn_right`, `slight_left`, `slight_right`, `sharp_left`, `sharp_right`, `keep_left`, `keep_right`, `merge`, `exit_highway`, `enter_highway`, `roundabout`, `uturn`, `cross_bridge`, `enter_tunnel`, `continue_named`, `arrive`.
4. **Honesty Constraint:** Lane counts, unmapped street names, bridge names, or tunnel names are never fabricated when absent from OSM edge attributes.

## Verification
- Backend `pytest`: [`test_v5_services_and_routes.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/tests/test_v5_services_and_routes.py) verified route feature metadata (`highway_type`, `bridge`, `tunnel`, `length_m`) and extended offline-graph SHA-256 integrity (`61 passed`).
- Frontend `Vitest`: Verified multi-edge corridor consolidation on NH27, junction branch detection (`turn_right` with intersecting bearings >= 2), `cross_bridge`, and absence of `"Unnamed NER road"`.
