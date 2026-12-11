# V6.1 Assistant Map Binding, Multi-Turn Follow-Ups & Factual Gate

## Map Overlay & Preview Binding
- `frontend/src/localAiClient.ts` extracts `showOnMap` and `showJunctionPreview` plus multi-turn follow-up intents (`shortest_detour`, `add_waypoint`, `take_me_there`, `show_prior_on_map`).
- `frontend/src/assistantTools.ts` builds typed `mapLayerHint` (`layers` + `scope`) via `buildLayerHintFromArgs(...)` and sets `openJunctionPreview: true` on `get_next_maneuver` when visual junction inspection is requested.
- `AssistantPanel.tsx` automatically triggers `activateServiceOverlay(mergedKeys, scope)`, `setAssistantHighlights(...)`, `focusPlaceOnMap(...)`, and `openPreview(...)` when map-display or next-junction queries succeed.

## Verified Queries & Observed Results
- **Vitest Gate (`src/v61AuditRegression.test.tsx`):** Verified deterministic routing, `mapLayerHint`, `openJunctionPreview`, and `"Service data not installed."` handling (`63/63` frontend tests passed).
- **Live Browser with Q4 ONNX (`scripts/verify_v61_acceptance.mjs`):**
  - `"Show hospitals on my map"` -> enabled `Hospitals` layer, plotted markers (`showHospitalsTriggered: true`).
  - `"Show fuel stations on my route"` -> enabled `Fuel` layer in corridor scope (`showFuelOnRouteTriggered: true`).
  - `"Show emergency telephone locations"` -> enabled `Phone` layers (`telephone`, `emergency_phone`), passed Factual Validation Gate and refused to invent absent telephone booths (`18_assistant_map_binding_queries.png`).
  - `"Find fuel and a hospital"` -> executed bounded multi-intent split (`multiIntentFuelAndHospital: true`).
  - `"Which is closest by road?"` -> ranked prior candidates cleanly.
  - `"Show the next junction"` -> opened **`Route preview — planned journey.`** and highlighted the next road maneuver segment (`19_assistant_multiturn_junction.png`).
  - `"Find Atlantis Super Hospital in Assam"` offline -> strictly abstained (`unknownAbstained: true`, `24_offline_assistant_queries.png`).
