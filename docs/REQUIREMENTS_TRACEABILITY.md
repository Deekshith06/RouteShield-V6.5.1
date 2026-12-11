# Requirements Traceability Matrix (Phase 0 Baseline)

| Req ID | Requirement Summary | Target Phase | Baseline Implementation | Baseline Verification | Status |
|---|---|---|---|---|---|
| REQ-01 | Real NER geospatial ingestion (8 states, OSM, 30m DEM, ADM2, precipitation, hazard inventories) | Phase 1 | `ingest_ner_geodata.py` (central corridor only, no hazard/flood inventory, no datasets bundled) | None executed in baseline | `PARTIALLY_IMPLEMENTED` |
| REQ-02 | Configurable regional map packs & coverage validation | Phase 1 / 5 | Single `BOUNDS` in `config.py` & `api.ts` | None | `MISSING` |
| REQ-03 | Scientifically validated hazard prediction (real labels, CV, calibration, baselines, cards) | Phase 2 | `ml_hazard_model.py` (`synthetic_history` only) | `test_open_meteo_anchor_is_latest_completed_hour` | `PARTIALLY_IMPLEMENTED` |
| REQ-04 | Dynamic risk-weighted routing (A* admissibility, closures, restrictions, modes, explanations) | Phase 3 | `routing_engine.py` (A* + SCC + 2 modes) | 4 unit tests in `test_audit_fixes.py` | `PARTIALLY_IMPLEMENTED` |
| REQ-05 | Real offline GPS & GNSS diagnostics + source classification | Phase 4 | Single-shot geolocation in `FieldReporterPWA.tsx` | None | `PARTIALLY_IMPLEMENTED` |
| REQ-06 | Complete offline maps & local Worker routing engine | Phase 5 | MVT tile cache (`db.ts`, `sw.ts`); no offline routing | None in baseline | `PARTIALLY_IMPLEMENTED` |
| REQ-07 | Turn-by-turn navigation & voice/visual guidance | Phase 6 | None | None | `MISSING` |
| REQ-08 | Map matching & dead reckoning (EKF/HMM/IMU + uncertainty) | Phase 7 | None | None | `MISSING` |
| REQ-09 | Optional camera Snap-to-Fix (if lawful georeferenced dataset exists) | Phase 8 | None | None | `MISSING` |
| REQ-10 | Offline field incident reporting (durable outbox, idempotency, verification, audit) | Phase 9 | `FieldReporterPWA.tsx`, `db.ts`, `sw.ts`, `main.py` | 3 PostGIS tests **skipped** in baseline | `PARTIALLY_IMPLEMENTED` |
| REQ-11 | Fleet telematics & logistics intelligence (simulated + optional live device) | Phase 10 | `telematics_ws.py`, `useTelematics.ts` | 1 unit test (`test_simulator_relinks...`) | `PARTIALLY_IMPLEMENTED` |
| REQ-12 | Executive GIS dashboard & responsive/accessible UI | Phase 11 | `Dashboard.tsx`, `MapCanvas.tsx`, `styles.css` | `npm run build` (`tsc` + `vite`) | `PARTIALLY_IMPLEMENTED` |
| REQ-13 | Security & privacy controls (ASVS/SSDF, dependency hygiene, RBAC, rate limit, audit log) | Phase 12 | `Caddyfile`, `roles.sql`, `main.py` | `pip-audit` (**42 CVEs in Pillow 12.3.0**), `npm audit` (0), `bandit` (2 low) | `FAILED` (CVE gate) |
| REQ-14 | Enterprise testing pyramid & CI/CD pipeline | Phase 13 | `backend/tests/test_audit_fixes.py` | `pytest`: 7 passed, 3 skipped | `PARTIALLY_IMPLEMENTED` |
| REQ-15 | Research paper, evidence trail & hackathon showcase pack | Docs / Release | `docs/CAPSTONE.md` | Baseline audit artifacts recorded | `PARTIALLY_IMPLEMENTED` |
