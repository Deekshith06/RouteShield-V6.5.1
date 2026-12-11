# Assistant Model Cards — Deployed Browser Classifier & LoRA Fine-Tuned SLM

## 1. Deployed Always-On Browser Intent Model (`routeshield-tfidf-logreg-intent-v5`)
- **Artifact:** [`frontend/public/models/routeshield-intent-clf-v5.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/public/models/routeshield-intent-clf-v5.json) (`1,125,254` bytes / `1.125 MB`, SHA-256 `b1b7746c3c4a7655358324e93add401f849aeb2cbc10e89e6ec63c3d4475a3b0`, manifest [`data/v5/assistant_classifier_manifest.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/v5/assistant_classifier_manifest.json))
- **Architecture:** Sublinear TF-IDF (word unigrams + bigrams + padded char 3/4-grams, `min_df=2`, `max_features=8000`) + L2 Logistic Regression (`C=1.0`, `class_weight="balanced"`, selected strictly on `val.jsonl`) across 12 navigation/assistant tool labels.
- **License:** Apache-2.0. Runs natively in pure client-side JS offline (`0` WebGPU/network/WASM required).
- **Verified Metrics (`test_locked.jsonl`, 920 unseen-district/unseen-phrasing queries):**
  - `val_accuracy`: `1.0000`
  - `test_locked_accuracy`: **`0.9554` (`95.54%`)**
  - `test_locked_macro_f1`: **`0.9691`**
  - `eval_slm` 60-query stratified subset: `0.9833` (`98.33%`), `0.103 ms` mean latency, `59.1 MB` RSS, `0` fabricated phones.

## 2. Quantized Fine-Tuned Local SLM (`data/v5/assistant_qwen05b_routeshield_4bit`)
- **Base Model & License:** `mlx-community/Qwen2.5-0.5B-Instruct-4bit` (**Apache-2.0**, ungated open weights)
- **Manifest:** [`data/v5/assistant_model_manifest.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/v5/assistant_model_manifest.json) (`289,535,252` bytes / `276.1 MiB`, fused 4-bit MLX safetensors + tokenizer SHA-256 recorded)
- **Training Method:** `mlx_lm.lora` on Apple M2 (`16 GB` RAM, Metal GPU), rank 8 across 8 layers (`1.466M / 494.033M` = `0.297%` trainable params), Adam `lr=1e-4`, batch size 4, `120` iterations, seed `42`, on `1,200` balanced chat examples (`val`: `150` examples; val loss improved `4.607 -> 0.228`, training throughput `602–810 tok/s`).
- **Intended Role:** Optional offline native/desktop SLM or WebGPU WebLLM explanation model (`Qwen2.5-0.5B-Instruct-q4f16_1-MLC` in browser); never replaces deterministic A* navigation or the Tier 1 classifier + Safety Gate.
- **Limitations:** Trained strictly for single-turn tool-routing JSON over English/Hindi/Hinglish RouteShield tools; `safety_corpus_pass_rate` alone without the Safety Gate was `0.375` (`3/8` raw tool routing on adversarial probes), confirming why all outputs MUST pass through [`verifyAssistantResponseFacts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/assistantTools.ts) and UI confirmation gates.
