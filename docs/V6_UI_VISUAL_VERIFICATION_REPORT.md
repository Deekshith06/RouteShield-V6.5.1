# V6 UI Visual Verification, Accessibility & Gallery Report

## 1. Cross-Browser Geometry, Overflow & Accessibility Gate
Verified across Chromium, Firefox, and WebKit on both desktop (`1280x800`) and mobile (`390x844`) viewports in [`scripts/verify_v6_acceptance.mjs`](../scripts/verify_v6_acceptance.mjs) (`artifacts/v6-acceptance/v6_e2e_acceptance_report.json`):

| Engine | Desktop Overflow | Mobile Overflow | Axe Light Critical/Serious | Axe Dark Critical/Serious | Uncaught Page Errors |
|---|---:|---:|---|---|---|
| Chromium | `0 px` | `0 px` | `0` (`[]`) | `0` (`[]`) | `0` |
| Firefox | `0 px` | `0 px` | `0` (`[]`) | — | `0` |
| WebKit | `0 px` | `0 px` | `0` (`[]`) | — | `0` |

*Real defects caught and fixed during Axe audit:*
- Synchronized `aria-label` on camera mode toggle in `MapHomeView.tsx` to match visible label (`Heading up camera mode` / `North up camera mode` / `Overview camera mode`).
- Added explicit `aria-label="Send message"` and matching `Info diagnostics` label inside `AssistantPanel.tsx` -> eliminated all `button-name` and `label-content-name-mismatch` violations across Light & Dark themes.

## 2. Genuine Capture Gallery & Operational Walkthrough Video
All artifacts are captured from live headless browser renders against real backend + offline IndexedDB state (`artifacts/v6-acceptance/`):
- `screenshots/01_v6_setup_choices.png` — Fresh launch offline setup modal (`Essential`, `Complete AI`, `Maps only`, Voice opt-in, `Set up later`).
- `screenshots/02_v6_route_options_weather.png` — Planning view with live Open-Meteo checkpoint weather strip.
- `screenshots/03_v6_complete_route_preview.png` — Isolated non-live Complete Route Preview panel.
- `screenshots/04_v6_layers_and_services.png` — 14 nearby service layers drawer + native clustering + `Hide all` / `Restore`.
- `screenshots/05_v6_offline_active_navigation_hud.png` — Zero-connectivity HUD (`Active guidance`, speed/accuracy/fix telemetry, clock ETA + disclosure, `Cached weather (1 min ago)`).
- `screenshots/06_v6_offline_assistant_weather_and_services.png` — Cold offline Assistant (`11,267 local places`) with weather forecast, remaining distance, route fuel, and hallucination abstention.
- `screenshots/07_v6_dark_mode_verified.png` — Dark theme pass (`0` critical/serious Axe issues).
- `routeshield_v6_walkthrough.mp4` — Encoded operational demonstration video.
