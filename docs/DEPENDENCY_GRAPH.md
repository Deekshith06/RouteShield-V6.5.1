# Dependency & Data-Flow Map — RouteShield NER

Grounded in static inspection of `backend/`, `frontend/`, `compose.yaml`, and `codebase-memory-mcp` graph (`Users-deekshith-Downloads-Chrome-ner-logistics-2`).

---

## 1. System Architecture & Data Flow

```mermaid
flowchart LR
    subgraph External["External Upstream Data (Online)"]
        OSM["OSM Overpass API"]
        DEM["OpenTopography SRTMGL1 (API key req.)"]
        ADM["geoBoundaries IND ADM2"]
        METEO["Open-Meteo Forecast API (0.25 deg)"]
        CARTO["CARTO Dark Matter + AWS Terrarium DEM"]
    end

    subgraph Pipelines["Offline/CLI Python Pipelines"]
        ING["backend/ner/ingest_ner_geodata.py\n(role: ner_ingest)"]
        ML["backend/ner/ml_hazard_model.py\n(role: ner_weather)"]
        DATA["/data volume\n(hazard.ubj, srtm/*.tif, india-adm2.geojson)"]
    end

    subgraph DB["PostgreSQL 16 + PostGIS + pgRouting"]
        T_DIST["districts"]
        T_ROAD["road_segments"]
        T_INC["incidents"]
        T_FLEET["fleet_vehicles"]
        T_REV["graph_revision + geography_generation"]
        V_EFF["effective_road_segments (view)"]
    end

    subgraph API["FastAPI Backend (backend/ner/main.py, role: ner_web)"]
        STORE["GraphStore (routing_engine.py)\nNetworkX MultiDiGraph + cKDTree + SCC"]
        SIM["Simulator (telematics_ws.py)\n25 simulated trucks + STRtree geofence"]
        MVT["mapbox_vector_tile encoder"]
    end

    subgraph GW["Caddy 2.10.2 Gateway (frontend/Caddyfile)"]
        AUTH["Basic Auth + Security Headers + 924 KB cap"]
    end

    subgraph Client["React 18 + Vite PWA (frontend/src/)"]
        DASH["Dashboard.tsx + MapCanvas.tsx + useTelematics.ts"]
        FIELD["FieldReporterPWA.tsx + db.ts (Dexie) + sw.ts (Workbox)"]
    end

    ADM --> ING
    OSM --> ING
    DEM --> ING
    ING --> T_DIST & T_ROAD & T_REV & DATA
    METEO --> ML
    DATA --> ML
    ML --> T_ROAD
    T_DIST & T_ROAD & T_INC --> V_EFF
    V_EFF --> STORE
    STORE --> SIM
    SIM --> T_FLEET
    STORE --> API
    T_ROAD --> MVT --> API
    API <--> AUTH
    AUTH <--> DASH & FIELD
    CARTO -.->|"online only"| DASH
```

---

## 2. Module Import & Call Dependencies

### Backend (`backend/ner/`)
- `config.py` -> leaf config (`HUBS`, `BOUNDS`, `RISK_ALERT`, `GEOGRAPHY_LOCK`, `MIN_TERRAIN_COVERAGE`, `DATA`, `MODEL_PATH`, `database_url()`).
- `contracts.py` -> Pydantic v2 strict models (`extra="forbid"`, `allow_inf_nan=False`), imported by `main.py`, `routing_engine.py`, `telematics_ws.py`.
- `data_files.py` -> `atomic_data_file` context manager, imported by `ingest_ner_geodata.py` and `ml_hazard_model.py`.
- `models.py` -> SQLAlchemy ORM mappings (`RoadSegment`, `Incident`, `FleetVehicle`); **dead/unused at runtime** (all SQL executes via `asyncpg`).
- `ml_hazard_model.py` -> imports `config`, `data_files`; imported by `ingest_ner_geodata.py`, `routing_engine.py`, `main.py`.
- `routing_engine.py` -> imports `config`, `contracts`, `ml_hazard_model`; imported by `main.py`, `telematics_ws.py`.
- `telematics_ws.py` -> imports `config`, `contracts`, `routing_engine`; imported by `main.py`.
- `main.py` -> orchestrates FastAPI app, `GraphStore`, `Simulator`, `ScenarioCache`, and endpoints.

### Frontend (`frontend/src/`)
- `api.ts` -> static `hubs`, `bounds`, TypeScript interfaces, runtime type-guards (`isRoute`, `isStatus`, `isRoads`, `isDistricts`, `isFleetFrame`, `isTileManifest`, `isReceipt`), `api()`, `requestRoute()`.
- `ui.tsx` -> `cn`, `Button`, `Card`, `MapBoundary`.
- `MapCanvas.tsx` -> imports `api`, `react-map-gl/maplibre`.
- `useTelematics.ts` -> imports `api`; manages `/ws/telematics` with 20s frame watchdog and exponential backoff.
- `db.ts` -> imports `api`, `dexie`; manages IndexedDB `ner-field-reports` (`reports` + `mapPacks`), Cache Storage `ner-offline-tiles-v2-*`, `navigator.locks` sync queue.
- `sw.ts` -> imports `workbox-precaching`, `workbox-routing`, `db` (`activePack`, `flushReports`, `SYNC_TAG`).
- `Dashboard.tsx` -> imports `api`, `MapCanvas`, `useTelematics`, `ui`.
- `FieldReporterPWA.tsx` -> imports `api`, `db`, `MapCanvas`, `ui`.
- `main.tsx` -> imports `Dashboard`, `FieldReporterPWA`, `db`, `virtual:pwa-register`.
