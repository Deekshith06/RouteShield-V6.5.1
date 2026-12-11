# Offline Voice & Spoken Turn Guidance Verification

## Honest Capabilities & Scheduling Design ([`offlineVoice.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineVoice.ts))

1. **Runtime Capability Inspection (`inspectOfflineVoiceCapabilities`):**
   - Queries `window.speechSynthesis.getVoices()` and checks `localService === true` to report OS-local text-to-speech voice availability (`localTtsVoicesCount`, `offlineLocalVoiceAvailable`).
   - Explicitly enforces `browserSttGuaranteedOffline = false`: browser `SpeechRecognition` / `webkitSpeechRecognition` typically routes audio to online OS/browser vendor cloud endpoints and is NEVER misrepresented as true offline ASR in browsers without native Whisper/Vosk runtimes.
   - Displays exact capability status inside [`SettingsView.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/SettingsView.tsx#L238-L240) (`Offline speech status: ...`).
2. **Maneuver Audio Focus Lock (`speakManeuverPriority` vs `speakAssistantReplyIfIdle`):**
   - Active turn-by-turn maneuver announcements (`speakManeuverPriority`, canceling prior utterances and asserting a `2800 ms` `activeManeuverLockUntilMs` guard) ALWAYS pre-empt conversational Assistant replies (`speakAssistantReplyIfIdle`) so turn warnings are never drowned out.
3. **Push-to-Talk Microphone Discipline (`startPushToTalkRecognition`):**
   - Strictly click/push-to-talk triggered in [`AssistantPanel.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/AssistantPanel.tsx) (no continuous background listening loop draining battery or recording passively).
   - Graceful fallback error prompt (`"Browser voice input unsupported here; type your query or use quick chips."`) when unavailable offline.
4. **Stationary Jitter & Reroute Audio Guards (`TurnNavigator`):**
   - Stationary jitter (`speed < 1.0 m/s` and `< 4.0 m` displacement) suppresses duplicate turn speech announcements (`announcement === null`, verified in [`v5IntelligentNavigation.test.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/v5IntelligentNavigation.test.tsx#L192-L193)); `OFF_ROUTE` reroutes cancel obsolete pending navigation speech via `synth.cancel()`.

## Scope Caveats
- Desktop headless Chromium (Playwright) does not bundle OS `SpeechRecognition` voices; automated tests verified visual-only fallback, priority gating, and Settings capability reporting, while interactive Android physical hardware voice/mic validation requires physical device testing alongside outdoor GNSS reception.
