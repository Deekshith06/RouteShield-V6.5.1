# V51-013 — Offline Voice Verification Report (`V51-022`)

## 1. Web Browser Offline Voice (`frontend/src/offlineVoice.ts`)
- **Offline Speech Synthesis (`TTS`):** `speakSafely` inspects `window.speechSynthesis.getVoices()` and `navigator.onLine`. When offline (`navigator.onLine === false`), it restricts voice synthesis strictly to `voice.localService === true` OS-installed offline voices and refuses to silently fail on remote cloud voices.
- **Audio Priority Arbitration:** `speakManeuverPriority()` locks audio focus for `2,800 ms` so conversational replies (`speakAssistantReplyIfIdle()`) never interrupt urgent turn warnings.
- **Honest Offline STT Disclosure:** `inspectOfflineVoiceCapabilities()` reports `browserSttGuaranteedOffline: false`. When offline, `startPushToTalkRecognition()` immediately refuses to start online Web Speech capture and instructs the user to use typed input, quick chips, or the Android companion Vosk runtime.

## 2. Android Native Offline Voice (`android-gnss-companion/.../OfflineVoiceController.kt`)
- **Vosk On-Device Speech Recognition (`com.alphacephei:vosk-android:0.3.75`):** Verifies `Manifest.permission.RECORD_AUDIO` and authenticates presence of local `filesDir/vosk-model-small-en-in/conf/model.conf` before starting 16 kHz `SpeechService` recognition. Never simulates speech transcripts when model files are absent.
- **Offline Android TextToSpeech:** Configured with `Locale("en", "IN")` and `KEY_FEATURE_NETWORK_SYNTHESIS = "false"` so spoken responses stay local without network fallback.
- **Optional Consent-Gated Setup (`OfflineSetupModal.tsx`):** Users must explicitly opt in to the optional ~45 MB Vosk speech pack checkbox; never auto-downloaded without consent.
