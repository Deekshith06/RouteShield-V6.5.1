# V6.1 Nearby Services Bar & 18 Selectable Map Layers Report

## Architecture (`frontend/src/serviceLayersCatalog.ts`)
Replaced the previous 14-item list with `SERVICE_LAYER_CATALOG` defining all **18** individually selectable categories, colors, and predicates:
1. `hospital` — Hospitals (`880` records)
2. `clinic` — Clinics (`3,367` combining `clinic` + `doctors`)
3. `pharmacy` — Pharmacies (`447`)
4. `fuel` — Petrol & diesel stations (`598`)
5. `charging_station` — EV charging stations (`8`)
6. `telephone` — Public telephones (`3`)
7. `emergency_phone` — Emergency telephones (`2`)
8. `police` — Police stations (`269`)
9. `fire_station` — Fire stations (`40`)
10. `ambulance_station` — Ambulance & rescue (`0` — honest empty state)
11. `restaurant` — Restaurants & food (`1,964` combining `restaurant` + `fast_food` + `cafe`)
12. `hotel` — Hotels & accommodation (`1,453` combining `hotel` + `guest_house` + `hostel` + `motel` + `camp_site`)
13. `car_repair` — Vehicle repair shops (`187` combining `car_repair` + `motorcycle_repair`)
14. `tyres` — Tyre repair shops (`85`)
15. `toilets` — Public toilets (`168`)
16. `drinking_water` — Drinking water (`68`)
17. `rest_area` — Rest areas (`0` — honest empty state)
18. `traffic_signals` — Traffic signals & stops (from synced junction dataset)

## UX Controls & Honest Empty States
- Visible top-center **Nearby Services Bar** (`[data-testid="nearby-services-bar"]`) provides 7 one-click quick groups (`Hospitals`, `Fuel`, `Emergency`, `Phone`, `Food`, `Stay`, `Repair`), `More (18)` trigger, 5 scope options (`Along route`, `Ahead`, `Near destination`, `Nearby`, `Viewport`), and loaded/showing counters.
- When essential data is missing: displays `"Service data not installed."` with an install link; when an enabled category like `Ambulance & rescue (0)` yields 0 records in scope: displays `"No mapped locations in this area."` (`14_layers_18_and_empty_honesty.png`).
- Clicking any facility marker opens an interactive card with coordinates, operating status (`Unknown` when absent), road/off-route distance, category honesty caveats (clinics / sparse OSM telephones), `Navigate`, `Add stop`, `Copy location`, and optional `Call`.
