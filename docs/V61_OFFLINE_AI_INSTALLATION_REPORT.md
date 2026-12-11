# V6.1 Real Browser Offline AI Installation & 6-Capability Readiness Matrix

## Implemented Capabilities (`AppContext.tsx` & `AssistantPanel.tsx`)
- Added live `aiReadiness: AiCapabilityReadiness` inspection and **`Install offline AI assistant`** workflow inside `AssistantPanel.tsx`.
- UI exposes a 6-row capability matrix (`[data-testid="ai-readiness-matrix"]`):
  1. `Essential-service data` (`11,267 places` once downloaded)
  2. `Offline search` (`Indexed & active` via `OfflinePlaceSearchIndex`)
  3. `Lightweight AI assistant` (`Local classifier + rules` via `route_shield_intent.json`)
  4. `Conversational AI model` (`Qwen 0.5B INT4` ONNX WASM shards via `/api/v1/offline-slm-manifest`)
  5. `Voice recognition` (honest browser speech synthesis/STT platform capability note — local STT requires OS support or native Android Vosk/Whisper)
  6. `Offline voice output` (Browser `speechSynthesis` status)

## Measured Real Browser Verification
- Automated Playwright verification (`scripts/verify_v61_acceptance.mjs`) clicked `[data-testid="install-offline-ai-btn"]` on a fresh Chromium profile, downloaded & SHA-256 verified the local ONNX Q4 shards from `/api/v1/offline-slm-model/*`, loaded the model into WebAssembly memory, and verified state transition to **`Full Q4 AI ready`** (`assistantQ4InstalledInBrowser: true`, screenshot `17_assistant_onnx_q4_ready.png`).
- After killing the FastAPI backend and restarting Chromium with `offline: true`, offline queries continued running against the locally cached Q4 ONNX engine and `11,267` IndexedDB places (`24_offline_assistant_queries.png`).
