# RouteShield NER — Native Android GNSS Companion

Pure-software browser PWAs cannot directly read satellite pseudorange or C/N0 registers through W3C `navigator.geolocation`. Where true hardware GNSS telemetry (GPS, GLONASS, Galileo, BeiDou, and Indian IRNSS/NavIC `GnssStatus` + `GnssMeasurementsEvent`) is needed, this native Kotlin companion emits structured JSON telemetry packets tagged `source = "android_native_gnss"` with monotonic `seq_no` anti-replay counters to `POST /api/v1/telemetry`.

## Build & Unit Test Verification

```bash
export JAVA_HOME="/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
export ANDROID_HOME="/opt/homebrew/share/android-commandlinetools"
cd android-gnss-companion
gradle testDebugUnitTest assembleDebug
```

## Qualification Boundary (`BLOCKED` for Hardware Silicon)

- Compilation (`assembleDebug` APK) and pure-Kotlin telemetry contract unit tests (`TelemetryPacketValidatorTest`) are executable cleanly on build hosts.
- Live RF satellite lock, NavIC `CONSTELLATION_IRNSS` reception, and C/N0 curves remain **BLOCKED** until installed onto a physical Android device via ADB (`adb devices`).
