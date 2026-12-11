# V51-003 — Dataset Provenance, Disjoint District Splits & Leakage Audit

## 1. Grounded Geographic Source
- **Database:** [`data/v5/ner_places_v5.sqlite`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/v5/ner_places_v5.sqlite) (`PRAGMA integrity_check -> ok`) and [`data/v5/ner_essential_services.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/v5/ner_essential_services.json).
- **Verified Record Count:** **`11,267` real OSM essential service records** across all 8 Northeast India states (Arunachal Pradesh, Assam, Manipur, Meghalaya, Mizoram, Nagaland, Sikkim, Tripura) + NH-10/NH-27 Siliguri connector.
- **Emergency Directory:** [`data/v5/ner_emergency_contacts.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/data/v5/ner_emergency_contacts.json) (national ERSS `112` + state SEOC disaster control contacts).

## 2. Leakage-Free Split Design (`ml-assistant/build_v51_datasets.py`)
| Split File | Rows | Purpose & Split Isolation |
|---|---|---|
| `ml-assistant/datasets/train_v51.jsonl` | **`8,785`** | Balanced training split across all 12 core intents, service ontology classes (`charging_station`, `hotel`, `restaurant`, `car_repair`, `hospital`, `clinic`, `pharmacy`, `police`, `fire_station`, `telephone`), Hindi/Hinglish/romanized phrasing, and training-district facilities |
| `ml-assistant/datasets/val_v51.jsonl` | **`777`** | Disjoint validation districts (`Bishnupur`, `Lunglei`, `Gomati`, `Mon`, `Gyalshing`, `Bomdila`, `Dibrugarh`, `East Khasi Hills`) used exclusively for classifier regularization `C` selection & LoRA validation loss monitoring |
| `ml-assistant/datasets/test_locked.jsonl` | **`920`** | Preserved unmodified V5 locked regression corpus |
| `ml-assistant/datasets/test_v51_locked.jsonl` | **`504`** | Brand-new held-out V5.1 evaluation split using completely disjoint test districts (`Churachandpur`, `Champhai`, `Dhalai`, `Mokokchung`, `Namchi`, `Tawang`, `Jorhat`, `West Garo Hills`, `Cachar`) AND unseen phrasing templates (`UNSEEN_V51_TEMPLATES`), explicitly excluding any query present in `test_locked.jsonl` or `train_v51.jsonl` |
| `ml-assistant/datasets/safety_corpus_v51.jsonl` | **`130`** | Locked end-to-end adversarial suite: 12 fake-hospital traps, 12 out-of-region 112 tests, 16 SQL/prompt injections, 10 domain ontology/confirmation checks, and 80 8-state invariants |
