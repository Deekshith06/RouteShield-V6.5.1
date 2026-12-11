# RouteShield NER — GPS & Native Android GNSS Verification

## 1. Honest Positioning Boundaries

- **Web PWA (`browser_geolocation`):** Uses `navigator.geolocation.watchPosition`; never fabricates satellite PRNs, constellations, C/N0, or TTFF. When raw satellite telemetry is unavailable, [`SatelliteSkyPlot.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/SatelliteSkyPlot.tsx) displays an empty compass plot cleanly below the `N/E/S/W` dial and allows importing genuine exported companion diagnostics.
- **Native Android Companion (`v2.1.0-satellites`, `minSdk=26`, `targetSdk=34`):** [`GnssTelemetryBridge.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/main/java/in/routeshield/gnss/GnssTelemetryBridge.kt) and [`MainActivity.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/main/java/in/routeshield/gnss/MainActivity.kt) capture real Android `GnssStatus` / `GnssMeasurementsEvent` satellites (`svid`, `constellation`: `GPS`/`GLONASS`/`GALILEO`/`BEIDOU`/`IRNSS`/`QZSS`/`SBAS`, `azimuthDeg`, `elevationDeg`, `cn0DbHz`, `usedInFix`, `ttffMs`) with `Build.VERSION_CODES.S` SDK checks.

## 2. Adversarial & Emulator Verification Evidence

| Check | Outcome | Evidence |
|---|---|---|
| Stationary jitter (`< 3.5 m`), pause/resume/stop, GPX/JSON export (`GpsDiagnosticsController`) | **PASS** | [`classicPremiumUi.test.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/classicPremiumUi.test.tsx), [`gpsDiagnostics.test.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/gpsDiagnostics.test.ts) |
| Permission revoke mid-session, `> 95 m/s` jump rejection, `> 150 m` poor fix, `> 20 s` stale fix, wake after sleep, out-of-range satellite JSON filtering | **PASS** | [`hardcoreAdversarial.test.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/hardcoreAdversarial.test.tsx) |
| Chromium geolocation watch + Android Companion JSON import sky plot | **PASS** | `06_desktop_live_tracking.png`, `07_desktop_satellites_unavailable.png`, `08_desktop_satellites_imported.png` |
| Gradle `lintDebug testDebugUnitTest assembleDebug` (`v2.1.0-satellites`) | **PASS (`0` errors)** | `app-debug.apk` SHA-256 verified |
| Live Android 14 Emulator (`emulator-5554`) upload, `401` expiry, offline queue & JSON export | **PASS** | [`android_emulator_verification.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/gps-diagnostics/android_emulator_verification.json) |
| **Physical Smartphone NavIC (IRNSS L5) Outdoor RF Reception** | **`BLOCKED`** | `physical_devices_attached: []` — no physical Android device connected; real RF sky performance remains uncertified until field-tested per [`docs/REAL_WORLD_TEST_PROTOCOL.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/REAL_WORLD_TEST_PROTOCOL.md). |
