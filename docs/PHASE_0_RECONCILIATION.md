# Phase 0 Baseline Reconciliation

**Date:** 2026-11-26  
**Canonical Repository:** `/Users/deekshith/Downloads/Chrome/ner-logistics 2` (`main` at `bcd35d6`, `dev/routeshield-ner` at `70f17cb`)

## Archives & Directories Inspected

| Artifact | Timestamp | Relationship to Canonical Repo | Key Differences |
|---|---|---|---|
| `Downloads/Chrome/ner-logistics 2/` | 2026-11-26 14:52 | **Canonical baseline** (`NER_Logistics_Bugfixed.zip` unpacked) | 54 files; includes Batches 1–5 + Bug Sweep F01–F06 (`docs/BUG_SWEEP.md`) |
| `Downloads/Chrome/NER_Logistics_Bugfixed.zip` | 2026-11-26 21:27 | Identical archive of `ner-logistics 2/` | Source archive of canonical baseline |
| `Downloads/ner-logistics/` | 2026-11-19 – 11-20 | Earlier pre-batch prototype | Older single-role schema, earlier `main.py` (15 KB vs 23.8 KB) and `routing_engine.py` (11.2 KB vs 18.6 KB) |
| `Downloads/Chrome/RouteShield_NER_Showcase_RC.zip` | 2026-11-24 08:13 | Divergent UI / Offline-Map showcase RC (142 files incl. QA logs) | Built before Nov 26 bugfixes (lacks F01–F06). Adds: `Toolbar.tsx`, `OfflineNavigation.tsx` (PMTiles viewer + `watchPosition` + compass heading-up + visual `snapDisplay`), `navigation/*`, `002_field_hazards.sql`, `RoadViewport.valid_until`, `reported_at` in `/api/v1/incidents`, OpenAPI contract tests (`test_audit_fixes_verified.py`). Explicitly lacks local routable graph / turn-by-turn engine (`docs/OFFLINE_NAVIGATION.md:27`). |
| `NER_Logistics_Offline_Upgrade.zip` | — | Not present on disk | Replaced by `ner-logistics 2` + selective findings in `RouteShield_NER_Showcase_RC.zip` |

## Selective Recovery Plan

1. **Keep canonical `ner-logistics 2` as sole foundation** — preserving all Nov 26 F01–F06 bugfixes, least-privilege DB roles, `test_audit_fixes.py`, and security hardening.
2. **Selectively adapt verified concepts (Phases 3–13)** without blind merging:
   - API contract parity tests (`test_audit_fixes_verified.py` pattern) and `RoadViewport.valid_until` / `reported_at` fields.
   - Multi-page navigation toolbar (`Toolbar.tsx` pattern) integrating Operations Map, Offline Navigation (with real local A* + turn-by-turn + map matching), Field Reporter, and System/Research views.
   - Strict GNSS/estimated/last-known position classification & compass-bounded short-horizon fallback (`navigationPosition.ts` safety bounds) integrated into Phase 4/7.
   - Extended hazard types (`pothole`, `blockage`) and `passable` inspection where compatible with verified closure rules (`002_field_hazards.sql`).
