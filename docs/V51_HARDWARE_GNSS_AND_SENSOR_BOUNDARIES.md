# V51-016 — Physical Hardware GNSS, Sensor & Environmental Honesty Boundaries

This document explicitly distinguishes what was directly tested in this workspace from capabilities that remain physically blocked without field hardware outdoors.

## 1. Directly Tested & Verified in Simulation / Local Runtimes
- **Android API 34 Emulator (`arm64-v8a`, `routeshield_api34`):** Native APK compilation, `libonnxruntime.so` inference, `ner_places_v5.sqlite` querying (`11,267` rows), prompt-injection guard, offline ontology matching, and `Mock`/ADB lifecycle tests executed cleanly.
- **Browser TypeScript / Playwright / Vitest Engines:** Navigation turn progression across all 8 Northeast corridors (`71,129` edges), `GpsDiagnosticsController` outlier/staleness/stationary-jitter handling, `RoadMapMatcher` tunnel dead-reckoning mode switching (`WAITING_FOR_LOCATION` -> `LOCATION_DEGRADED` -> `NAVIGATING`), and `@huggingface/transformers` WASM/ONNX wiring.
- **Calibrated Routing Disclaimers:** Every offline/online route explicitly warns that hazard predictions use historical weather/terrain proxies and do **not** guarantee physical road safety or monsoon clearance.

## 2. Explicitly `BLOCKED` (Not Tested / Not Claimed)
- **Physical Outdoor Smartphone GNSS & NavIC/IRNSS RF Reception:** No physical Android smartphone was attached via USB/Wi-Fi ADB in clear-sky, urban canyon, dense canopy, or mountain tunnel field drives. Live satellite carrier-to-noise (`C/N0`), dual-frequency L5/S-band IRNSS lock counts, and cold/warm/hot Time-To-First-Fix (TTFF) on real GNSS chipsets remain **BLOCKED**.
- **In-Browser Guaranteed Offline Speech-to-Text (`Whisper WASM`):** `frontend/src/offlineVoice.ts` truthfully marks Web Speech `SpeechRecognition` as requiring OS/online cloud services when offline; real offline speech recognition runs via Android companion `vosk-android` once the user provisions the optional Vosk EN-IN acoustic model pack (`~45 MB`).
- **True Physical Dead-Reckoning IMU Sensor Drift Measurements:** Wheel-speed CAN/IMU accelerometer drift during multi-kilometer Himalayan tunnel blackouts cannot be certified without physical vehicle sensors.
