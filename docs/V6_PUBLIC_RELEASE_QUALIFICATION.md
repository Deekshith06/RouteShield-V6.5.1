# V6 Public Release Qualification & Classified Decision

## 1. Release Classification Gate (Three-Tier Honesty Standard)

| Release Tier | Status | Evidence Basis & Blocking Conditions |
|---|---|---|
| **1. Public Research & Navigation Demonstration Release** | **QUALIFIED** | Clean TypeScript/Vite PWA build (`27` SW entries), `59/59` Vitest (`13` files) including property-based & download-chaos tests, `66/66` backend `pytest` (`NER_FRESH` & `NER_TEST`), Chromium/Firefox/WebKit cross-browser & cold zero-connectivity acceptance (`0` Axe Light/Dark critical/serious violations), `10,000`-tick navigation soak (`89.5 ms`, `+4.7 MB` RSS), V6 intent classifier (`98.70%` / `98.21%` / `98.19%`) & `32/32` E2E assistant verification, `npm audit` `0`, `trivy` `0`, `gitleaks` `0` source secrets, genuine `882` OSM junction controls & honest SVG diagram fallback (`0/32` direction-matched photos), and clean Android debug APK compilation + `testDebugUnitTest`. |
| **2. Controlled Physical Field Pilot** | **BLOCKED** | Physical smartphone outdoor RF testing, multi-constellation live sky-view GNSS accuracy / L1+L5 NavIC lock under canopy, and physical cellular drop handover could not be executed (no physical Android handset connected via `adb devices`). |
| **3. Field-Certified Safety / Emergency Dispatch System** | **NOT CERTIFIED** | RouteShield NER is a risk-informed offline navigation & travel research demonstrator. Static hazard probabilities, historical landslide weights, Open-Meteo forecasts without live road-closure telemetry, and unverified crowdsourced OSM facility opening hours are **never** a road safety guarantee or certified emergency dispatch system. |

## 2. Explicit Scope Disclosures & Residual Limitations
- **Android AGP Lint Under Host JDK 27:** Kotlin compilation, `testDebugUnitTest`, and `assembleDebug` (`app-debug.apk`) passed cleanly (`BUILD SUCCESSFUL`), whereas AGP `lintAnalyzeDebug` raised an ASM `27.0.1.1` host-JDK runtime mismatch.
- **Street-Level Junction Photo Coverage:** Strictly audited at `0.0%` (`0/32`) direction-matched licensed corridor junction photos (`docs/V6_IMAGERY_COVERAGE_AUDIT.md`); UI renders verified OSM SVG topology diagrams (`JunctionDiagramSvg`) cleanly without fabricated photos.
- **Traffic & Arrival Time:** Live highway traffic feeds are unavailable offline; clock ETAs explicitly display `"Estimated arrival time — live traffic unavailable"`.
- **Verification Artifacts Preserved:** Previous `V4`, `V5`, `V5.1`, and `V5.2` branches, datasets, models, and release ZIPs remain preserved verbatim.
