# Feature Gap Analysis — RouteShield NER

Classification taxonomy per Section 4: `IMPLEMENTED_AND_VERIFIED`, `IMPLEMENTED_NOT_VERIFIED`, `PARTIALLY_IMPLEMENTED`, `MISSING`, `FAILED`, `BLOCKED`, `NOT_APPLICABLE`.

| Phase | Feature / Capability | Current Status | Evidence in Baseline Repo | Gap Summary |
|---|---|---|---|---|
| P1 | OSM road network ingestion | `IMPLEMENTED_NOT_VERIFIED` | `backend/ner/ingest_ner_geodata.py:127-205` | Overpass-only (`osmnx`); no resumable PBF ingestion, no turn restrictions, limited `BOUNDS`, no live run in audit |
| P1 | DEM slope & elevation sampling | `IMPLEMENTED_NOT_VERIFIED` | `ingest_ner_geodata.py:60-124` | OpenTopography SRTMGL1 requires API key; non-resumable download; NaN gradient edge bleed |
| P1 | Full 8-state NER geographic coverage | `MISSING` | `backend/ner/config.py:6-15`, `frontend/src/api.ts:3-10` | `BOUNDS` omits Sikkim, most of Arunachal Pradesh, southern Tripura, western/upper Assam; only 7 hubs |
| P1 | Configurable regional map packs & manifests | `MISSING` | `main.py:408-420` | Single static `BOUNDS` tile manifest only; no state/corridor pack manifests or dataset checksums |
| P1 | Historical precipitation & landslide/flood inventories | `MISSING` | — | Only Open-Meteo 4-day forecast/past window; no historical archive, NASA COOLR / ISRO / flood inventory |
| P2 | Hazard scoring pipeline (XGBoost + Open-Meteo) | `PARTIALLY_IMPLEMENTED` | `backend/ner/ml_hazard_model.py` | Trained solely on synthetic logistic formula (`synthetic_history`); no real labelled data, calibration, spatial/temporal CV, baseline comparison, dataset/model cards |
| P3 | Dynamic A* risk-weighted routing | `IMPLEMENTED_AND_VERIFIED` (unit) / `PARTIALLY_IMPLEMENTED` (spec) | `backend/ner/routing_engine.py`, `test_audit_fixes.py` | Verified on unit fixtures (geodesic bound, closed edges, expiry). Missing turn restrictions, vehicle restrictions, shortest/commodity/emergency modes, route explanation details, full-graph SLA benchmark |
| P4 | Real offline GPS & GNSS diagnostics | `PARTIALLY_IMPLEMENTED` | `FieldReporterPWA.tsx:92-125` | Single-shot `getCurrentPosition` + accuracy display only. Missing continuous tracking, source classification, stale/poor accuracy warnings, track export, native Android GNSS companion |
| P5 | Offline vector display tiles | `IMPLEMENTED_NOT_VERIFIED` | `main.py:408-465`, `db.ts:130-185`, `sw.ts:17-35` | Works for single `BOUNDS` in prior notes; lacks size estimates, cancellation, resumable download, quota checks, offline styles/glyphs |
| P5 | Offline routable graph & local routing engine | `MISSING` | — | No local graph storage, Web Worker A* engine, offline rerouting, or parity test against server routing |
| P6 | Turn-by-turn navigation & voice guidance | `MISSING` | — | No maneuver extraction, guidance UI, off-route rerouting, or Web Speech / visual fallback |
| P7 | Map matching & dead reckoning | `MISSING` | — | No HMM/geometric map matching, EKF/IMU sensor fusion, drift/confidence decay, or tunnel trace tests |
| P8 | Optional camera Snap-to-Fix localization | `MISSING` | — | No reference dataset, feature matcher, or gated UI; must be researched/validated or explicitly disabled |
| P9 | Offline field incident reporting | `PARTIALLY_IMPLEMENTED` | `FieldReporterPWA.tsx`, `db.ts`, `sw.ts`, `main.py:315-391` | Strong UUID idempotency, photo compression, Dexie outbox. Missing location source/timestamp fields, description, reporter identity, audit history, road reconciliation UI, quota checks; PostGIS tests skipped in baseline |
| P10 | Fleet telematics & logistics intelligence | `PARTIALLY_IMPLEMENTED` | `backend/ner/telematics_ws.py`, `useTelematics.ts` | 25 simulated trucks + 5 km geofencing exist. Missing deterministic scenarios, configurable count, commodity prioritization, real-device telemetry ingestion mode |
| P11 | Executive GIS dashboard & UI/UX | `PARTIALLY_IMPLEMENTED` | `Dashboard.tsx`, `MapCanvas.tsx`, `styles.css` | Basic 3-column dark ops UI works and builds. Missing separate landslide/flood/weather layers, closure review panel, offline nav, freshness timestamps, system health/metrics, accessibility & visual regression tests |
| P12 | Security & privacy hardening | `PARTIALLY_IMPLEMENTED` | `Caddyfile`, `roles.sql`, `main.py` | Least-privilege DB roles & upload cap exist. **FAIL/GAP**: `Pillow 12.3.0` has 42 CVEs; no app-level RBAC/sessions, no CSP, no rate limiting, no audit log table, no retention policy |
| P13 | Enterprise testing & CI/CD | `PARTIALLY_IMPLEMENTED` | `backend/tests/test_audit_fixes.py` | 10 backend pytest cases (7 pass, 3 PostGIS skipped). Missing frontend tests (Vitest), E2E (Playwright), property/fuzz/mutation/load/chaos tests, CI/CD workflows |
| Doc | Research paper & hackathon pack | `PARTIALLY_IMPLEMENTED` | `docs/CAPSTONE.md` | Brief capstone pitch/viva exists; full research report, dataset/model cards, ADRs, license register, and hackathon pack missing |
