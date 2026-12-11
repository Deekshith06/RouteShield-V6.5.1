# Local AI Model Comparison & Ablation Benchmark Report

**Hardware:** Apple M2 (`arm64`, `macOS-27.3-arm64-arm-64bit`, `16.0 GB` unified memory).  
**Source Data:** [`ml-assistant/reports/model_comparison_report.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/reports/model_comparison_report.json) & [`data/v5/assistant_classifier_manifest.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/v5/assistant_classifier_manifest.json).  
**Evaluated Splits:** `eval_slm` (`60` stratified unseen-district/unseen-phrasing queries across all 12 tool classes), `full_test_locked` (`920` unseen queries), and `safety_corpus` (`8` adversarial probes).

| Candidate Model | Parameter Scale / Artifact | `eval_slm` Acc (`n=60`) | Full `test_locked` Acc (`n=920`) | Valid Tool JSON | Safety Corpus Pass | Fabricated Phones | Mean Latency (ms) | Peak RSS (MB) | Verdict |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| Deterministic Rule Baseline | Rule heuristic | `73.33%` | N/A | N/A | N/A | `0` | `0.05` | N/A | Fallback only |
| **`routeshield-tfidf-logreg-intent-v5`** | **`1.125 MB` JSON weights** | **`98.33%`** | **`95.54%`** (`0.9691` F1) | N/A (exact enum) | Grounded in `assistantTools.ts` | **`0`** | **`0.103`** | **`59.1`** | **DEPLOYED (Tier 1 Primary)** |
| Pretrained `SmolLM2-360M-Instruct` | `360M` | `8.33%` | N/A | `41.67%` | `12.5%` | `1` | `693.0` | `823.0` | Rejected (poor JSON & safety) |
| Pretrained `Qwen3-0.6B-4bit` | `0.6B` 4-bit | `6.67%` | N/A | `28.33%` | `12.5%` | `1` | `631.4` | `219.1` | Rejected (`<think>` budget exhausts JSON) |
| Pretrained `Qwen2.5-0.5B-Instruct-4bit` | `0.5B` 4-bit | `38.33%` | N/A | `83.33%` | `25.0%` | `0` | `308.4` | `400.2` | Base for LoRA tuning |
| Pretrained `Qwen2.5-1.5B-Instruct-4bit` | `1.5B` 4-bit | `48.33%` | N/A | `98.33%` | `87.5%` | `1` | `640.5` | `1189.9` | Too heavy for browser (`1.19 GB` RSS) + 1 phone leak |
| Fine-tuned `Qwen2.5-0.5B-LoRA-4bit` (Unfused) | `0.5B` + LoRA | `71.67%` | N/A | `93.33%` | `25.0%` | `0` | `215.6` | `574.9` | Intermediate checkpoint |
| **Fused Quantized `RouteShield Qwen2.5-0.5B-4bit`** | **`289.5 MB` 4-bit fused** | **`83.33%`** | N/A | **`96.67%`** | `37.5%` | **`0`** | **`225.5`** | **`790.7`** | **Optional Native/Desktop SLM** |

## Scientific Conclusions
1. Fine-tuning `Qwen2.5-0.5B-Instruct-4bit` via Apple Silicon MLX LoRA boosted unseen-district tool accuracy by **+45.0 percentage points** (`38.33% -> 83.33%`), outperforming a `3x` larger zero-shot `Qwen2.5-1.5B` (`48.33%`) while eliminating fabricated phones (`0`) and cutting latency nearly 3x (`640.5 ms -> 225.5 ms`).
2. Even after fine-tuning, our compact **`1.125 MB` balanced TF-IDF/Linear classifier achieved `95.54%` full-test accuracy (`98.33%` on `eval_slm`) at `2,189x` lower latency (`0.103 ms` vs `225.5 ms`) and `13x` lower RSS (`59.1 MB`)** — confirming empirically that small domain-trained linear/sparse routing + deterministic Safety Gate is strictly superior for core offline browser tool selection.
3. Unmodified pretrained SLMs (`SmolLM2-360M`, `Qwen3-0.6B`, `Qwen2.5-1.5B`) each fabricated at least `1` ungrounded phone number under adversarial probing, validating our mandatory `verifyAssistantResponseFacts` hard block.
