# RouteShield NER — Physical Hardware & Real-World Field Test Protocol

**Status of Environment Gates Covered by This Protocol:**
- **Physical Android Native GNSS Companion Test:** `BLOCKED` in software/container build environment (no ADB-connected physical Android phone with GNSS silicon or Android SDK/Gradle installed on build host).
- **Prospective Road Slope & Post-Monsoon Field Validation:** `BLOCKED` pending physical highway survey across NER corridors (model currently validated only on retrospective NASA COOLR `2007–2017` presence-only catalog + Copernicus DEM GLO-30 + ERA5).

---

## 1. Android Native GNSS & NavIC/IRNSS Field Verification Protocol

### Prerequisites
- Physical Android smartphone supporting `GnssMeasurements` and L5/IRNSS (`Build.VERSION.SDK_INT >= 30` recommended for `GnssStatus.CONSTELLATION_IRNSS`), e.g. Snapdragon / Dimensity handset supporting dual-band L1+L5 NavIC.
- Android Studio / Gradle 8+ with Android SDK platform tools installed.
- RouteShield NER backend reachable over HTTPS/WireGuard from field test device, or paired via USB ADB port-forwarding.

### Test Procedure
1. **Build & Install Companion Bridge:**
   - Package [`GnssTelemetryBridge.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/main/java/in/routeshield/gnss/GnssTelemetryBridge.kt) inside a signed Android companion app with `ACCESS_FINE_LOCATION` runtime grant.
   - Verify no `MOCK_PROVIDER` or synthetic coordinates are enabled in Developer Options.
2. **Open-Sky Multi-Constellation Baseline (Guwahati / Shillong Benchmark):**
   - Hold device stationary for `180 s` under open sky.
   - Record raw packets emitted with `source = "android_native_gnss"`.
   - Pass criteria:
     - `satellitesUsedInFix >= 8`, non-zero `rawMeasurementCount`, plausible `meanCn0DbHz` (`25–45 dB-Hz`).
     - Log whether `irnssNavicUsed > 0` on NavIC-capable hardware.
     - Verify `95th percentile` horizontal drift against surveyed benchmark coordinate is `<= 15 m`.
3. **Steep Valley & Canopy Drive Test (NH-6 Guwahati -> Nongpoh -> Shillong):**
   - Run browser PWA (`/offline-map`) side-by-side with Android native GNSS bridge over a `>= 30 km` winding ascent.
   - Compare `browser_geolocation` vs `android_native_gnss` accuracy, update cadence, and battery-saver mode (`5 s` throttle vs `1 s` high-accuracy).
   - Export `.gpx` and diagnostics JSON (`exportTrackAsGpx` / `exportDiagnosticsJson`) and inspect cross-track error against imported OSM road geometries.

---

## 2. Tunnel & Canopy Loss Dead-Reckoning Qualification

### Test Corridors
- Covered concrete tunnels, dense bamboo/sal valley cuts, or reinforced multi-level parking structure exit simulating complete sky blockage.

### Procedure
1. Establish continuous `matched_gps` lock along approach road (`>= 10 s` at `>= 20 km/h`).
2. Enter sky-obstructed zone so GNSS fixes drop.
3. Observe [`RoadMapMatcher.stepDeadReckoning`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/mapMatching.ts):
   - Verify uncertainty grows monotonically with elapsed blackout duration and prior speed (`lastAccuracyM + dt * (2.5 + 0.18 * v)`).
   - Verify mode cleanly transitions to `degraded_unlocalized` (`confidence = 0`) if outage exceeds `60 s` or uncertainty exceeds `200 m`.
   - Upon sky exit, verify clean re-lock (`matched_gps`) onto exit road segment without lingering tunnel ghost jumps.

---

## 3. Offline PWA Pack & Field Incident Stress Protocol

1. Pre-download target state pack (`meghalaya`, `sikkim`, or `ner-central-corridor`) while connected to LTE/Wi-Fi.
2. Enable **Airplane Mode** physically on handset.
3. Force-close browser, reopen `/offline-map`, and confirm service worker serves cached shell + `.pbf` vector tiles with zero cellular data.
4. Compute offline detour route across regional hubs; capture latency, turn steps, and voice guidance readability under bright sunlight.
5. Capture and compress a geotagged field landslide photograph (`> 3 MB` camera JPEG) on `/field-report`, submit offline, confirm IndexedDB persistence across device reboot, then re-enable LTE and verify idempotent server reconciliation (`200 OK`, no duplicate rows).

---

## 4. Prospective Field Hazard Model Calibration Campaign

To advance past retrospective presence-only evaluation (`TRL 5` -> `TRL 7+`):
- Conduct systematic **negative slope surveys** (`unfailed cut slopes` along NH-6, NH-10, NH-27, NH-44) matched against confirmed monsoon failures during **June–September JJAS** to establish true conditional failure probabilities under natural road-km exposure rather than `1:4` background sampling priors.
- Validate `flood_hazard_from_discharge` empirically against Central Water Commission (CWC) Assam & Sikkim river-gauge stage hydrographs.
