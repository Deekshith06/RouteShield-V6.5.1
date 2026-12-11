# V6.1 Screenshot Evidence & Walkthrough Video Index

- **Artifact Directory:** `artifacts/v61-acceptance/`
- **Walkthrough Video:** `artifacts/v61-acceptance/routeshield_v61_walkthrough.mp4` (`9.5 MB`, H.264 MP4 compiled via `ffmpeg`)
- **Verified Screenshot Suite (`25` PNGs in `artifacts/v61-acceptance/screenshots/`):**
  1. `01_desktop_chromium.png` — Chromium 1280x800 initial map & planning workbench
  2. `02_mobile_chromium.png` — Chromium 390x844 mobile viewport (`0 px` horizontal overflow)
  3. `03_desktop_firefox.png` — Firefox 1280x800 layout verification (`0 px` overflow)
  4. `04_desktop_webkit.png` — WebKit desktop verification (`0 px` overflow)
  5. `05_mobile_webkit_safari_engine.png` — WebKit mobile 390x844 Safari engine check (`0 px` overflow)
  6. `06_setup_modal_fresh.png` — First-visit Onboarding / Download Offline Package dialog
  7. `07_essential_setup_ready.png` — Provisioning completion (`Setup state: READY`, `963` tiles + `11,267` places)
  8. `08_settings_about_diagnostics.png` — Settings screen in Light theme
  9. `09_route_weather_planning.png` — Route planning view with above-the-fold `Corridor weather forecast` & clean 2-row Nearby Services Bar
  10. `10_route_preview_steps.png` — `Route preview — planned journey.` (`Step 25 of 125`), highlighted maneuver edge & topology diagram
  11. `11_route_line_overview.png` — Full selected corridor fit via `Route overview` control
  12. `12_map_hospitals_fuel.png` — `Hospitals (880)` + `Fuel (598)` map clusters active (`Showing 246`)
  13. `13_map_phone_emergency_layers.png` — `Emergency (309)` + `Phone (5)` combined map clusters (`Showing 274`)
  14. `14_layers_18_and_empty_honesty.png` — Expanded `Nearby services (18)` panel + `Ambulance & rescue (0)` honest `"No mapped locations in this area."` banner
  15. `15_facility_popup_details.png` — Assistant + map facility focus pin & action buttons
  16. `16_assistant_readiness_before.png` — Expanded 6-row AI capability readiness matrix pre-ONNX install
  17. `17_assistant_onnx_q4_ready.png` — Post-install **`Full Q4 AI ready`** state (`11,267 places`, ONNX Q4 verified in memory)
  18. `18_assistant_map_binding_queries.png` — Map-binding queries (`Show hospitals`, `Show fuel stations`, `Show emergency telephone locations`)
  19. `19_assistant_multiturn_junction.png` — Multi-turn follow-up + `"Show the next junction"` opening Route Preview & highlighting active segment
  20. `20_nav_waiting_location.png` — Honest `Waiting for location` state before fix receipt
  21. `21_nav_active_moving_vehicle.png` — Active guidance HUD (`Heading up`, `±9 m`, `50 km/h`, directional vehicle marker & petrol pump badge)
  22. `22_nav_pause_suspended.png` — Paused state (`Navigation paused`)
  23. `23_offline_cold_dark_verified.png` — Zero-connectivity cold restart in Dark theme showing offline teal route & cached weather
  24. `24_offline_assistant_queries.png` — Offline Q4 assistant queries, cached weather answer & hallucination refusal (`Atlantis Super Hospital`)
  25. `25_reconnected_online_weather.png` — Automatic Online transition on backend recovery
