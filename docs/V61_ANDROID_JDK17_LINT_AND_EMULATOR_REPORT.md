# V6.1 Android JDK 17 Lint, Build & API 34 Emulator Verification

## Toolchain Remediation (JDK 17)
- System default JVM was missing / incompatible with Android Lint 31.x; configured explicit `JAVA_HOME=/opt/homebrew/opt/openjdk@17` (`OpenJDK 17.0.19`) and `ANDROID_HOME=/opt/homebrew/share/android-commandlinetools`.
- Executed cleanly inside `android-gnss-companion/`:
  - `./gradle --no-daemon lintDebug testDebugUnitTest assembleDebug` -> **`BUILD SUCCESSFUL in 46s`** (`:app:lintDebug` passed with **0 errors**, 14 informational/deprecation warnings; unit tests & APK build `app-debug.apk` passed).

## Real Android 14 Emulator (`routeshield_api34`) Verification
Executed via `python3 scripts/verify_android_emulator.py` against booted `emulator-5554` (`Android 14`) bridged via `adb reverse tcp:18120 tcp:18120`:
- `startup_verified: true`
- `permission_grant_revoke_verified: true`
- `telemetry_upload_verified: true` (`UPLOAD_OK seq=1`, verified `1` persisted telemetry row in PostgreSQL via `/api/v1/telemetry/live`)
- `session_expiration_401_verified: true` (`SESSION_EXPIRED code=401` after server logout)
- `offline_onnx_sqlite_fts5_verified: true` — Local Android SQLite FTS5 (`11267 places indexed`) + `onnxruntime` linear intent classifier returned in `31 ms`: `"Found 6 hospital record(s). Closest: Critical Care Hospital (Kamrup Metropolitan, Assam) · 0.5 km · Tel: Not recorded · Operating status: Unknown."`
- `network_failure_queue_verified: true` (`NETWORK_FAILURE queued=2`)
- `diagnostic_export_verified: true` & `lifecycle_home_resume_verified: true`
- **Hardware GNSS Gate:** `physical_gnss_rf_gate: "BLOCKED"` (0 physical Android devices attached; satellite constellation/SNR reception over real RF cannot be certified on emulator).
