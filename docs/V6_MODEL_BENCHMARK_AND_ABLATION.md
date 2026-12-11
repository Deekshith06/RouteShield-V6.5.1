# V6 Intent Model Retraining, Benchmark & Ablation Report

## 1. Leakage-Free V6 Training & Evaluation Splits
Generated via [`ml-assistant/build_v6_datasets.py`](../ml-assistant/build_v6_datasets.py) and trained via [`ml-assistant/train_v6_classifier.py`](../ml-assistant/train_v6_classifier.py) with strict query deduplication against all locked test splits:

| Dataset Split | Count | Role & Isolation Contract |
|---|---:|---|
| `train_v6.jsonl` | 8,912 | Balanced NER corridor queries + weather & ETA expansions |
| `val_v6.jsonl` | 801 | Held-out districts hyperparameter C selection (`best_c = 1.0`, Macro-F1 `1.0000`) |
| `test_locked.jsonl` | 920 | Preserved V5 baseline locked benchmark (0 overlap) |
| `test_v51_locked.jsonl` | 504 | Preserved V5.1 unseen districts & ontology locked benchmark (0 overlap) |
| `test_v6_locked.jsonl` | 552 | Unseen V6 weather + ETA + locked multi-district split (0 overlap) |

## 2. Measured Classifier & End-to-End Hybrid Evaluation Results
Retrained artifact exported to [`frontend/public/models/routeshield-intent-clf-v5.json`](../frontend/public/models/routeshield-intent-clf-v5.json) (`1,384,374` bytes, SHA-256 `8f66fa966d6a302eb64283d7dde1c08699ca6aeb98fdfb3e791ed8f2bcaa8c46`) and synchronized to Android APK assets:

- **Trained Classifier Standalone (`train_v6_classifier.py`):**
  - `test_locked` (920): **98.70% accuracy**, `0.9893` macro-F1
  - `test_v51_locked` (504): **98.21% accuracy**, `0.9477` macro-F1
  - `test_v6_locked` (552): **98.19% accuracy**, `0.9500` macro-F1
- **Deployed Hybrid Assistant Pipeline (`scripts/eval_v52_complete_assistant.ts`):**
  - `original_920_test_locked`: Rules-only `65.87%` -> Classifier-only `98.70%` -> **Hybrid deployed `98.91%` (`910/920`)**
  - `new_v51_test_locked`: Rules-only `43.85%` -> Classifier-only `98.21%` -> **Hybrid deployed `98.02%` (`494/504`)**
  - `end_to_end_task_eval` (32 multi-turn, conversational, Hindi/Hinglish, safety & across-river cases): **`32/32` (`100.0%`) passed**

## 3. SLM Quantized Runtimes Preserved
Both fine-tuned `Qwen2.5-0.5B-Instruct` quantized deployments (`data/v5/routeshield-qwen05b-v51-browser-onnx/onnx/model_q4.onnx` and `data/v5/routeshield-qwen05b-v51-onnx-int4`) are preserved and integrity-verified alongside the deterministic factual grounding gate.
