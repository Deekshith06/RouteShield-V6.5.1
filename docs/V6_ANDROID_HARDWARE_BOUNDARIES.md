# V6 Android GNSS Companion & Physical Hardware Boundaries

## 1. Android Implementation Updates
- Updated [`android-gnss-companion/app/src/main/assets/routeshield-intent-clf-v5.json`](../android-gnss-companion/app/src/main/assets/routeshield-intent-clf-v5.json) with the V6 retrained classifier including `get_weather_forecast` (`test_locked`: `98.70%`, `test_v51_locked`: `98.21%`, `test_v6_locked`: `98.19%`).
- Updated [`android-gnss-companion/app/src/main/java/in/routeshield/gnss/LocalAssistantEngine.kt`](../android-gnss-companion/app/src/main/java/in/routeshield/gnss/LocalAssistantEngine.kt) to handle `get_weather_forecast` honestly offline without fabricating meteorological metrics while keeping SQLite FTS5 service search and 112 directory 100% functional.
- **Verified Build & Unit Tests:** `ANDROID_HOME=/opt/homebrew/share/android-commandlinetools gradle --no-daemon testDebugUnitTest assembleDebug` completed with `BUILD SUCCESSFUL in 6s` (note: AGP `lintAnalyzeDebug` failed under host JDK 27 runtime due to upstream AGP Lint ASM compatibility).

## 2. Honest Hardware Verification Boundary (Physical GPS Test = BLOCKED)
- **What Is Verified:** Android Kotlin compilation, `testDebugUnitTest`, debug APK packaging (`app-debug.apk`), FTS5 offline search, ONNX Runtime Android bindings, and honest unavailable browser constellation disclosure in `satelliteDiagnostics.ts`.
- **What Is Explicitly BLOCKED:** Live physical-device multi-constellation GNSS outdoor sky-view testing, real L1/L5 NavIC satellite acquisition under mountain canopy, physical USB/BLE cellular drop handover, and thermal soak on retail Android silicon — no physical smartphone USB device was connected during this workspace session (`adb devices` detected no physical handset).
- **Release Implication:** Prevents classification as a physical field pilot or emergency-certified system; does not block Public Research & Software Demonstration Release with transparent disclosures.
