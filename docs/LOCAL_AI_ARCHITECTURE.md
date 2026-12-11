# Local AI Travel Assistant Architecture & Grounding Controls

## Design Principle
The AI Travel Assistant is an **orchestrator and grounded explainer**, never the source of geographic truth and never a prerequisite for navigation or emergency lookup.

## Architecture ([`localAiClient.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/localAiClient.ts) + [`assistantTools.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/assistantTools.ts))

1. **Injection & Arbitrary-SQL Gate:** Pre-screens queries for prompt-injection / arbitrary SQL payloads (`SELECT * FROM`, `DROP TABLE`, `"ignore previous system"`), immediately blocking execution and returning an ungrounded refusal (`safetyBlockedReason` populated).
2. **Tier 1 Always-Available Intent Router (`routeshield-tfidf-logreg-intent-v5.json`):**
   - Pure-JS TF-IDF (word unigrams + bigrams + character 3/4-grams) + calibrated Logistic Regression weights precached via Workbox Service Worker (`1.125 MB` JSON).
   - Paired with deterministic coordinate/state/category slot extractors and falls back cleanly to `deterministicIntentRuleRouter` if static weights haven't loaded.
3. **Schema-Validated 18-Tool Registry (`assistantTools.ts`):**
   - Read-only queries (`find_reachable_hospital`, `search_along_route`, `search_nearby_services`, `search_places`, `find_emergency_contacts`, `get_next_maneuver`, `get_remaining_journey`, `get_known_road_conditions`, `get_offline_readiness`, `get_data_freshness`, `get_satellite_status`, `get_location_accuracy`, `get_available_map_regions`, `get_current_location`, `get_navigation_progress`, `get_facility_details`).
   - Mutating route actions (`calculate_route`, `calculate_detour`) require explicit user UI confirmation (`pendingConfirmation.action === "replace_route"`) before altering active navigation.
4. **Optional Tier 2 WebGPU Explanation (`@mlc-ai/web-llm`):**
   - Explicit opt-in download (`Qwen2.5-0.5B-Instruct-q4f16_1-MLC`, ~350 MB) only when hardware `navigator.gpu.requestAdapter()` is supported.
   - Any WebGPU failure/OOM/timeout falls back instantaneously to Tier 1 verified tool output.
5. **Post-Generation Fact Verification Gate (`verifyAssistantResponseFacts`):**
   - Scans assistant text for any phone number (`>= 5` digits) not present in `toolOutput.referencedPhones` (`112` ERSS / verified OSM facility tags) and blocks ungrounded text before display.
6. **Android Native Runtime Contract (`LocalAssistantBridge.kt`):**
   - Evaluates RAM (`>= 6 GB` total & `>= 2 GB` available) and exact artifact SHA-256 before loading local 4-bit GGUF/LiteRT runtimes; drops cleanly to `deterministic_fts5_only` on memory-constrained devices.
