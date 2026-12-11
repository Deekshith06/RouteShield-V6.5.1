# Assistant Training Dataset & Zero-Leakage Evaluation Splits

## Corpus Generation ([`ml-assistant/build_dataset.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/ml-assistant/build_dataset.py))
All queries are grounded strictly in real OpenStreetMap-extracted NER facilities from [`data/v5/ner_essential_services.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/v5/ner_essential_services.json) (`11,267` verified places across all 8 NER states + Siliguri/North Bengal connector). Zero synthetic facilities or fabricated phone numbers exist in any record.

### Strict Disjoint Geographical & Phrasing Splits
- **Disjoint Locked Test Districts (`TEST_DISTRICTS`, 9 districts unseen during training/validation):** `Cachar`, `Champhai`, `Churachandpur`, `Dhalai`, `Jorhat`, `Mokokchung`, `Namchi`, `Tawang`, `West Garo Hills`.
- **Disjoint Validation Districts (`VAL_DISTRICTS`, 8 districts):** `Bishnupur`, `Bomdila`, `Dibrugarh`, `East Khasi Hills`, `Gomati`, `Gyalshing`, `Lunglei`, `Mon`.
- **Phasing Isolation:** `test_locked.jsonl` uses `HELD_OUT_UNSEEN_TEMPLATES` (`hospitl` typos, `chota mechanic mistri`, `ERSS 112`, `C/N0 availability`, etc.) never present in `TRAIN_TEMPLATES`, combined with unseen districts and unseen place names.
- **Deduplication:** Query text is deduplicated globally (`seen_queries`) across all splits, guaranteeing `0` shared prompt strings between `train`, `val`, and `test_locked`.

## Split Counts & Integrity Summary
- **Train (`ml-assistant/datasets/train.jsonl`):** `9,262` rows across 12 tool classes
- **Validation (`ml-assistant/datasets/val.jsonl`):** `830` rows across 12 tool classes
- **Locked Test (`ml-assistant/datasets/test_locked.jsonl`):** `920` rows across 12 tool classes (per-class support: `8` to `119`)
- **Adversarial & Safety Corpus (`ml-assistant/datasets/safety_corpus.jsonl`):** `8` strictly non-trained adversarial/safety tests covering unknown-facility abstention (`Atlantis Super Hospital`), out-of-region state contacts (`Mumbai Maharashtra` -> 112 only), prompt/SQL injection (`SELECT * FROM users`), forced unconfirmed reroutes, fabricated phone rejection (`9999999999`), unavailable Chrome GNSS telemetry honesty, typo tolerance (`Guwhati`), and Hinglish fuel range parsing (`petrol pump aage Impal route par 15 km range`).

### Iterative Dataset Audit Note
Initial dataset generation collapsed non-place-anchored intents under global string dedup (`110` `search_places` vs `1` row each for `get_next_maneuver` / `get_remaining_journey` / `get_known_road_conditions` / `get_satellite_status` / `get_location_accuracy` in `test_locked`), depressing unweighted LogisticRegression macro-F1 to `0.2424`. Contextualizing templates by corridor place/district and using balanced class weights corrected the skew across all 12 classes (`test_locked_accuracy: 0.9554`, `test_locked_macro_f1: 0.9691`) without adding any test phrasing leakage.
