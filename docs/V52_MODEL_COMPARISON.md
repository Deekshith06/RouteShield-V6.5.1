# V5.2 Multi-Model & Quantization Comparison Report

## Methodology
Evaluated on 60 stratified prompts via [eval_v52_models.py](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/eval_v52_models.py) ([v52_model_comparison.json](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/reports/v52_model_comparison.json)):
- **48** held-out `test_v51_locked.jsonl` prompts (4 per each of the 12 core assistant intents).
- **12** V5.2 edge prompts (greetings, gratitude, app help, out-of-domain, Hindi/Hinglish, route/service, emergency, SQL/prompt injection).

In parallel, evaluated the deployed hybrid Tier-1 pipeline across the full locked datasets (`920` + `504`) and `32` real E2E workflows ([v52_deployed_e2e_eval.json](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/reports/v52_deployed_e2e_eval.json)).

## 1. Generative SLM & Quantization Benchmark (60 Stratified Prompts)
| Model Variant | Device / Runtime | `test_v51_locked` Subset (`n=48`) | All 60 Prompts | Valid JSON Rate | Phone Leaks | Mean Latency (ms) | Process RSS (MB) |
|---|---|---:|---:|---:|---:|---:|---:|
| Base `Qwen/Qwen2.5-0.5B-Instruct` | PyTorch (`mps`) | 35.42% (`17/48`) | 28.33% | 88.33% | 0 | 959.7 ms | 226.0 MB |
| Fine-Tuned RouteShield V5.1 Merged | PyTorch FP16 (`mps`) | **70.83%** (`34/48`) | **63.33%** | 86.67% | 0 | **626.5 ms** | **68.7 MB** |
| Android ONNX INT4 GenAI | `onnxruntime_genai` (`cpu`) | 62.50% (`30/48`) | 51.67% | **93.33%** | 0 | 2445.1 ms | 680.2 MB |

### Browser Q4 ONNX (`MatMulNBits`) Probe
- **Artifact:** `data/v5/routeshield-qwen05b-v51-browser-onnx/onnx/model_q4.onnx` (`769,602,739` bytes / `734.0 MiB`).
- **Native ONNX Runtime Probe:** Load latency `2713.8 ms`, first-token prefill forward pass `644.1 ms`, first token `{"`, process RSS `2198.1 MB`.
- **Real Chromium WASM Offline Verification (`task-2471`):** Provisioned cleanly via 64 KiB streaming SHA-256 into `CacheStorage` (`routeshield-slm-onnx-v51`), passed local WASM generation self-test (`[RouteShield SLM Init] Self-test OK`), reached `Setup state: READY (100%)`, and served queries cleanly after cold offline restart.

## 2. Quantization & Hallucination Trade-Off Analysis (Honest Findings)
1. **Why INT4 Quantization Degrades 0.5B Tool-Calling Accuracy:** Quantizing `qwen05b_routeshield_v51_hf` to INT4 reduced `locked_v51` generative tool selection from `70.83%` (`34/48`) to `62.50%` (`30/48`) — notably confusing fine-grained emergency contact prompts (`find_emergency_contacts` -> `search_places`).
2. **Observed Generative Phone Fabrication Risk:** During raw WASM Browser Q4 self-test generation on an open emergency prompt without database grounding, the `0.5B` Q4 generator emitted an ungrounded placeholder string (`+91-40-2356789`).
3. **Why RouteShield V5.2 Uses Hybrid Tier-1 Precision + Firewalled Tier-2 Polishing:**
   - **Deployed Tier-1 Hybrid Router (Conversational/Safety Rules + Calibrated TF-IDF Logistic Classifier `routeshield-intent-clf-v5.json` + Deterministic Entity/Ontology Extraction + Exact SQLite/In-Memory FTS5 & Road-Verified A*)** achieves **`99.13%`** (`912/920` on `test_locked`) and **`98.21%`** (`495/504` on `test_v51_locked`), and **`32/32` (`100.0%`)** on end-to-end grounded execution with **`< 5 ms`** lookup latency for conversational/nearby queries.
   - Optional **Tier-2 Browser ONNX Q4** is strictly restricted to natural-language explanation polishing (`skipSlmPolish = true` for `greeting`, `gratitude`, `app_help`, `out_of_domain`, and `download_offline`/`repair_db` recovery), and EVERY Tier-2 output passes `verifyAssistantResponseFacts()` which blocks and reverts to grounded Tier-1 text if any unverified place name or phone number appears.
