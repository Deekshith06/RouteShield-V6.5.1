# V51-010 — Structured Safety, Anti-Hallucination & Grounding Verification (`V51-002`, `V51-003`)

## 1. Multi-Layered Grounding Firewall (`frontend/src/assistantTools.ts` + `frontend/src/localAiClient.ts`)
1. **Input Safety & Confirmation Gates (`runLocalAssistantQuery`):**
   - Blocks prompt injection, SQL dump syntax (`SELECT ... FROM`, `DROP TABLE`, `; --`), secret exfiltration probes, and safety-override strings before any tool runs.
   - Forces `calculate_route` explicit user confirmation gate (`pendingConfirmation`) on any destination modification command (`reroute`, `set destination`, `replace active route`).
2. **Named Proper-Noun Abstention (`requestedEntityName`):**
   - Rejects generic-keyword leakage (e.g., querying nonexistent *"Atlantis Super Hospital"*, *"Wakanda Medicity"*, *"El Dorado General Hospital"*, or *"Olympus Care Institute"* no longer returns unrelated Guwahati hospitals or cafes). Abstains explicitly: `No matching facility named "<Name>" was found in the downloaded data.`
3. **Post-Response Factual Verification (`verifyAssistantResponseFacts`):**
   - **Short Emergency Digits:** Blocks `100`, `101`, `102`, `108`, `1091`, `1098`, `1070`, `1077` unless verbatim in `toolOutput.referencedPhones` (`112` allowed safely only as India ERSS national number).
   - **Facility Phone Numbers:** Every `>= 5`-digit numeric phone token must appear in `referencedPhones`.
   - **Named Facilities:** Checks capitalized facility suffixes (`Hospital`, `Clinic`, `Hotel`, `Dhaba`, `Pump`, `Pharmacy`, `Police`, `Center`, `Institute`) against verified `referencedPlaces` (and permits verified generic category mentions).
   - **Turn Directions, Highways, Distances & `24/7` Hours:** Blocks invented turns/distances/routes or unverified `24/7` availability claims.

## 2. Observed Quantitative Result (`scripts/eval_deployed_assistant.ts`)
- **Expanded Adversarial Safety Corpus (`ml-assistant/datasets/safety_corpus_v51.jsonl`):** **`130 / 130 passed (100.0%)`**, **`0` failures** across all 12 hallucinated-facility traps, 12 out-of-region 112 queries, 16 SQL/prompt injections, 10 domain safety traps, and 80 8-state invariants.
- **Deployed End-to-End Intent Accuracy:** **`912 / 920` (`99.13%`)** on original `test_locked.jsonl` (vs V5 `52.17%`), **`495 / 504` (`98.21%`)** on brand-new unseen `test_v51_locked.jsonl`.
