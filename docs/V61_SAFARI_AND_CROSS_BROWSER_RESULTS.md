# V6.1 Browser Matrix, WebKit & macOS Safari Verification Results

Executed in `scripts/verify_v61_acceptance.mjs` against production build `frontend/dist` (`APP_BUILD_INFO.version === '6.1.0'`).

| Browser / Engine | Viewport Testing | Layout Overflow (`scrollWidth - innerWidth`) | `axe-core` Critical/Serious Violations | Uncaught Page Errors | Status |
|---|---|---|---|---|---|
| Chromium (Playwright) | 1280x800 & 390x844 (Light + Dark) | `0 px` desktop, `0 px` mobile | `0` (light & dark audited) | `0` | **PASS** (`01_desktop_chromium.png`, `02_mobile_chromium.png`, `23_offline_cold_dark_verified.png`) |
| Firefox (Playwright) | 1280x800 & 390x844 | `0 px` desktop, `0 px` mobile | `0` | `0` | **PASS** (`03_desktop_firefox.png`) |
| WebKit (Playwright / Safari Engine) | 1280x800 & 390x844 | `0 px` desktop, `0 px` mobile | `0` | `0` | **PASS** (`04_desktop_webkit.png`, `05_mobile_webkit_safari_engine.png`) |
| Native macOS Safari (`safaridriver`) | `/Applications/Safari.app` (`macOS 27.3`) | N/A | N/A | N/A | **BLOCKED (Host Safari Setting)**: `safaridriver` responded `"Could not create a session: You must enable 'Allow remote automation' in the Developer section of Safari Settings to control Safari via WebDriver."` |

## Notes
- Core WebKit engine layout, responsive drawer math, and `axe-core` compliance are verified via Playwright WebKit (`0 px` overflow, `0` critical/serious accessibility violations, `0` page errors).
- Native `/Applications/Safari.app` WebDriver session automation requires user opt-in in Safari Settings (`Allow remote automation`), which was not bypassed per security boundaries.
