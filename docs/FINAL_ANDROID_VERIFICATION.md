# RouteShield NER — Android Companion Verification Report

**Module:** [`android-gnss-companion/`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/) (`applicationId = "in.routeshield.gnss"`, `versionName = "2.1.0-satellites"`, `minSdk = 26`, `compileSdk = 34`, `targetSdk = 34`)

---

## 1. Per-Constellation Satellite Capture Extension (`v2.1.0-satellites`)

- Extended [`GnssTelemetryBridge.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/main/java/in/routeshield/gnss/GnssTelemetryBridge.kt) and [`MainActivity.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/main/java/in/routeshield/gnss/MainActivity.kt) to capture structured native `GnssStatus` / `GnssMeasurementsEvent` telemetry without fabricating absent signals:
  - Per-satellite fields exported inside `nativeGnss`: `svid`, `constellation` (`GPS`, `GLONASS`, `GALILEO`, `BEIDOU`, `IRNSS`, `QZSS`, `SBAS`), `azimuthDeg`, `elevationDeg`, `cn0DbHz`, `usedInFix`, plus `ttffMs`, `rawMeasurementCount`, `deviceModel`, and `measurementTimestampMs`.
  - Guarded multi-band baseband C/N0 readout safely with `Build.VERSION.SDK_INT >= Build.VERSION_CODES.S`.
  - Expanded [`TelemetryPacketValidatorTest.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/test/java/in/routeshield/gnss/TelemetryPacketValidatorTest.kt) unit test suite (`IRNSS` / `GALILEO` / `BEIDOU` sky coordinates + validation boundaries).
- Retained prior lint clearance (`DataExtractionRules`, `backup_rules.xml`, `HardcodedText`, `SetTextI18n` all clean — `0` lint errors).

---

## 2. Executed Gradle Verification (`lintDebug` + `testDebugUnitTest` + `assembleDebug`)

- **Command:** `JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ANDROID_HOME=/opt/homebrew/share/android-commandlinetools gradle lintDebug testDebugUnitTest assembleDebug --console=plain`
- **Result:** **`BUILD SUCCESSFUL`** (`0` errors)
- **Debug APK Artifact (Kept Separate From Any Signed Release APK):**
  - Path: [`android-gnss-companion/app/build/outputs/apk/debug/app-debug.apk`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/build/outputs/apk/debug/app-debug.apk)
  - **Observed Debug APK SHA-256 (`v2.1.0-satellites`):** `793a1184e99de5035198bee2580ac543277183f7518f8711f3749479113557cf`

---

## 3. Live Android 14 Emulator E2E Verification (`emulator-5554`)

Executed [`scripts/verify_android_emulator.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/verify_android_emulator.py) against booted Android 14 emulator (`emulator-5554`, artifact [`artifacts/gps-diagnostics/android_emulator_verification.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/gps-diagnostics/android_emulator_verification.json)):

- **Verified End-to-End Flows:**
  1. App launch & UI rendering (`RouteShield NER GNSS Companion`, enrolled device `ANDROID-EMU-75F267`).
  2. Runtime location permission grant & revoke handling.
  3. Live FastAPI backend telemetry ingestion (`UPLOAD_OK seq=1`, `telemetry_stored_rows: 1`).
  4. Session expiration handling (`SESSION_EXPIRED code=401`).
  5. Network outage queueing (`NETWORK_FAILURE queued=2`).
  6. JSON diagnostic export verification (`appVersion: "2.1.0-satellites"`, honest empty `nativeGnss.satellites: []` before start) & home/resume lifecycle stability.

---

## 4. Physical Device Hardware GNSS Boundary (`BLOCKED`)

| Check | Status | Cause & Honest Scope |
|---|---|---|
| Physical Smartphone GNSS / NavIC (IRNSS L5) RF Reception | **`BLOCKED`** | `adb devices -l` shows **zero physical phones** attached (`physical_devices_attached: []`). Live outdoor satellite constellations, multi-band L1/L5 C/N0 signal levels, and canyon/monsoon corridor tests **must** be executed on physical Android hardware per [`docs/REAL_WORLD_TEST_PROTOCOL.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/REAL_WORLD_TEST_PROTOCOL.md). |

---

## 5. Debug vs Signed Release APK Separation

- `android-gnss-companion/app/build/outputs/apk/debug/app-debug.apk` is strictly an **unsigned/debug-key test artifact** (`android:usesCleartextTraffic` disabled except local emulator `10.0.2.2` / `localhost` in `network_security_config.xml`) and **must never** be published as a Play Store / end-user signed release binary.
- Public end-user APK/AAB release requires configuring an operator-held hardware/HSM or KMS signing keystore outside version control (`signingConfigs.release` supplied via external secret environment variables).
