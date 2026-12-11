# RouteShield NER V5 — Navigation & Four-Layer Intelligence Architecture

## Overview

RouteShield NER V5 (`feature/v5-intelligent-offline-navigation`) preserves the V4 cartographic UI, `71,129`-edge 8-state NER + North Bengal connector topology, calibrated hazard models, PostGIS security controls, and offline Web Worker A* router while restructuring runtime decision-making around four strictly decoupled layers:

### Layer 1 — Deterministic Navigation Engine
- **Files:** [`turnByTurn.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/turnByTurn.ts), [`offlineRouter.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineRouter.ts), [`mapMatching.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/mapMatching.ts), [`gpsDiagnostics.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/gpsDiagnostics.ts), [`AppContext.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/AppContext.tsx)
- **Responsibilities:** Route calculation (server PostGIS A* and offline Web Worker A* over SHA-256-verified packed graphs), node-via/way-via/HGV turn restrictions, consolidated maneuver generation (`buildTurnSteps`), 12-state session lifecycle (`TurnNavigator`), forward-monotonic map matching, off-route detection, automatic local offline rerouting, arrival detection, and junction geometry extraction.
- **Invariant:** Operates 100% deterministically without any network request or language-model inference.

### Layer 2 — Offline Geographic Knowledge Engine
- **Files:** [`backend/ner/essential_services.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/essential_services.py), [`offlineSearch.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/offlineSearch.ts), [`routeServiceDiscovery.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/routeServiceDiscovery.ts), [`emergencyDirectory.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/emergencyDirectory.ts)
- **Responsibilities:** Local IndexedDB storage (`routeshield_offline_places_v2`), SHA-256 verification of the `11,267`-record NER essential services catalog (`data/v5/ner_places_v5.sqlite` & `/api/v1/offline-places`), typo-tolerant & multilingual search (`OfflinePlaceSearchIndex`), corridor-aware A* detour distance & road-reachability verification (`discoverServicesAlongRoute`), and verified `112`/SDMA/SEOC emergency numbers.

### Layer 3 — Local AI Travel Assistant
- **Files:** [`localAiClient.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/localAiClient.ts), [`assistantTools.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/assistantTools.ts), [`AssistantPanel.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/AssistantPanel.tsx), [`routeshield-intent-clf-v5.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/public/models/routeshield-intent-clf-v5.json)
- **Responsibilities:** On-device intent classification across 12 travel & diagnostics intents (`routeshield-tfidf-logreg-intent-v5`, `1.125 MB` browser JSON, `0.103 ms` Python eval / `< 5 ms` browser JS), schema-validated execution across 18 typed tools, prompt/SQL-injection defense, confirmation gating on route mutations, post-generation phone/coordinate/facility grounding gate (`verifyAssistantResponseFacts`), and optional WebGPU WebLLM explanation (`Qwen2.5-0.5B-Instruct-q4f16_1-MLC`).

### Layer 4 — Online Intelligence Enhancement
- **Files:** [`connectivityMode.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/connectivityMode.ts), [`backend/ner/main.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/main.py), [`db.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/db.ts)
- **Responsibilities:** Non-blocking 3-mode health probing (`ONLINE` / `OFFLINE` / `DEGRADED_CONNECTION`), server weather/discharge/hazard snapshot hydration, regional pack generation checks, fleet WebSocket telematics, and authenticated offline incident outbox sync upon signal recovery.

## Research & Technology Decisions

| Component | Decision & Artifact | License | Offline Compatibility | Why Chosen |
|---|---|---|---|---|
| Web map & rendering | `maplibre-gl` (`corridorStyle`) | BSD-3-Clause | Complete via Workbox + IndexedDB/CacheStorage | Preserves V4 cartography & self-hosted MVT vector tiles (`963` tiles in `ner-all`). |
| Local intent routing | Compact TF-IDF + Balanced LogisticRegression (`1.125 MB`) | Apache-2.0 | Complete in pure JS + SW precache | `95.54%` accuracy (`0.9691` macro-F1) on 920 unseen queries; `0` WebGPU/network dependency. |
| Optional generative SLM | `Qwen2.5-0.5B-Instruct-4bit` (`ml-assistant`) | Apache-2.0 | Complete after consent download (`289.5 MB` fused / WebLLM MLC) | Outperformed `SmolLM2-360M` and `Qwen3-0.6B`; fine-tuning raised accuracy `38.33% -> 83.33%`. |
| Local services extraction | `osmium` C++ `KeyFilter` -> SQLite FTS5/R*Tree + JSON | BSL-1.0 (osmium) / ODbL-1.0 (OSM) | Complete (`7.0 MiB` SQLite, `7.2 MiB` JSON) | Extracts real mapped NER facilities in ~4.9s without synthetic padding. |
| Android companion & local runtime contract | Kotlin + SQLite FTS5 + `LocalAssistantBridge` | Apache-2.0 | Complete (offline APK; physical GNSS outdoor RF test `BLOCKED`) | Gates local 4-bit SLM (`>= 6 GB` RAM, `>= 2 GB` free) via SHA-256 before loading; falls back cleanly. |
