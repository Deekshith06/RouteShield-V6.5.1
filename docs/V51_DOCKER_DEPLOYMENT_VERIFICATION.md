# V51-018 — Docker & Clean Environment Provisioning Verification

## 1. Docker Compose Essential Services & Model Provisioning (`compose.yaml` + `backend/ner/main.py`)
- Updated `compose.yaml` (`api` service volumes) to mount `./data/v5:/opt/ner-v5-data:ro` alongside the `geodata:/data:ro` volume so fresh container installs always have access to:
  - `ner_places_v5.sqlite` (`11,267` places, FTS5 + R*Tree)
  - `ner_essential_services.json`
  - `ner_emergency_contacts.json`
  - `assistant_v51_onnx_manifest.json` & optional quantized SLM model directory (`routeshield-qwen05b-v51-browser-onnx`)
- Updated `_v5_data_dir()` in `backend/ner/main.py` to automatically fall back cleanly from `MODEL_PATH.parent / "v5"` to `/opt/ner-v5-data` when running inside isolated Docker containers.

## 2. Backend Database & Security Verification
- Executed complete 62-test backend suite (`NER_FRESH_DATABASE_URL`, `NER_TEST_DATABASE_URL`, `DATABASE_URL` connected to PostGIS `ner_fresh` / `ner_test` on `127.0.0.1:55432`):
  - **`62 passed in 150.93s`, `0 skipped`, `0 failed`**.
  - Covers `test_v5_sqlite_fts5_and_rtree_search_accuracy`, `test_v5_offline_places_and_emergency_contacts_endpoints` (`version == "5.1"` complete manifest SHA-256 verification), `test_v5_route_geojson_and_offline_graph_include_topology_metadata`, and `test_v51_offline_slm_endpoints_prevent_path_traversal` (confirming `404` rejection on path-traversal probes `/api/v1/offline-slm/../../ner/main.py`), plus all V4 PostGIS RLS, turn restriction, and ML hazard regression tests.
