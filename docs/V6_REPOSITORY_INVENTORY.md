# RouteShield NER V6 — Repository Inventory & Baseline Checksums (Phase 0)

- **Branch:** `feature/v6-live-journey-intelligence` (branched cleanly from V5.2 HEAD `4342d0f00e72909bc2f788c6ecc19f08cc3c83b4`)
- **Generated Inventory File:** [v6_source_inventory.json](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/v6-audit/v6_source_inventory.json) (`440` source, script, migration, config, and test files with individual SHA-256 checksums)

## 1. Production Source Entry Points & Exact Verified Line Counts
- **Backend (`backend/ner/`, 17 files):**
  - `main.py` (`2,102` lines, FastAPI API & middleware)
  - `routing_engine.py` (`855` lines, PostGIS road graph + hazard-weighted A*)
  - `security.py` (`759` lines, scrypt/PBKDF2, DB-backed RBAC sessions, distributed sliding-window rate limiter)
  - `ingest_ner_geodata.py` (`660` lines)
  - `hazard_training.py` (`589` lines) & `ml_hazard_model.py` (`496` lines, Open-Meteo `forecast` + `flood` grid + XGBoost landslide scorer)
  - `essential_services.py` (`465` lines) & `osm_pbf.py` (`397` lines, pyosmium extractor)
  - `telematics_ws.py` (`362` lines), `contracts.py` (`340` lines), `datasets.py` (`292` lines), `dem_providers.py` (`195` lines), `regions.py` (`143` lines), `models.py` (`83` lines), `config.py` (`31` lines), `data_files.py` (`20` lines)
- **Frontend (`frontend/src/`, 42 modules + tests):**
  - Core Engine & AI: `AppContext.tsx` (`1,403`), `offlineStorage.ts` (`1,269`), `turnByTurn.ts` (`1,106`), `assistantTools.ts` (`1,057`), `localAiClient.ts` (`1,000`), `FieldReporterPWA.tsx` (`728`), `offlineRouter.ts` (`655`), `MapCanvas.tsx` (`649`), `offlineSearch.ts` (`501`), `gpsDiagnostics.ts` (`461`), `routeServiceDiscovery.ts` (`456`), `provisioningCoordinator.ts` (`428`), `api.ts` (`341`), `mapMatching.ts` (`311`), `db.ts` (`251`), `offlineDownloadManager.ts` (`236`), `satelliteDiagnostics.ts` (`184`), `connectivityMode.ts` (`181`), `placeSearch.ts` (`173`), `offlineVoice.ts` (`154`), `emergencyDirectory.ts` (`142`), `streamingSha256.ts` (`135`), `landmarkNavigation.ts` (`119`), `Dashboard.tsx` (`117`), `offlineNavigationEngine.ts` (`108`), `sw.ts` (`71`), `authSession.ts` (`58`), `useTelematics.ts` (`57`), `multilingual.ts` (`52`), `snapToFix.ts` (`29`), `buildInfo.ts` (`9`)
  - UI Views & Components: `LocationAndTrackingView.tsx` (`803`), `RouteSheet.tsx` (`697`), `AssistantPanel.tsx` (`622`), `OfflineMapManager.tsx` (`621`), `AppShell.tsx` (`572`), `MapHomeView.tsx` (`565`), `OperationsView.tsx` (`519`), `SettingsView.tsx` (`317`), `EmergencyModal.tsx` (`251`), `OfflineSetupModal.tsx` (`271`), `SatelliteSkyPlot.tsx` (`182`), `JunctionDiagramSvg.tsx` (`117`)
- **Android Native Companion (`android-gnss-companion/app/src/main/java/in/routeshield/gnss/`, 8 Kotlin files):**
  - `LocalAssistantEngine.kt` (`437`), `MainActivity.kt` (`283`), `OfflinePlacesRepository.kt` (`209`), `GnssTelemetryBridge.kt` (`186`), `OfflineVoiceController.kt` (`134`), `TelemetrySessionClient.kt` (`83`), `LocalAssistantBridge.kt` (`79`), `TelemetryPacketValidator.kt` (`42`)

## 2. Preserved Datasets, Migrations & Release Archives
- **Migrations (`backend/migrations/`):** `001_batches_1_2.sql` through `006_v5_essential_services.sql` (live PostgreSQL `ner_fresh` counts verified: `71,129` `road_segments`, `12` `turn_restrictions`, `11,267` `essential_services`).
- **Geospatial & ML Assets:**
  - `data/raw/north-eastern-zone-latest.osm.pbf` (`105M`) & `data/raw/eastern-zone-latest.osm.pbf` (`236M`), Copernicus DEM tiles (`data/dem/`), `era5_ner_2007_2017.json` (`9.3M`), `nasa_glc_coolr.csv` (`8.1M`), `hazard_bundle.*` & `hazard.ubj`.
  - `data/v5/ner_places_v5.sqlite` (`7,376,896` bytes, SHA-256 `9113806436e26fa1da2632b14d68e021b856211d40e8257f9148004d7d6b81f6`)
  - `data/v5/ner_essential_services.json` (`7,553,256` bytes, SHA-256 `af237d6f1b644928c8166dac639c775ee09eabeb160c8a8c4681129dc915cae7`)
  - `data/v5/routeshield-qwen05b-v51-browser-onnx/` (`785,480,088` bytes total) & `data/v5/routeshield-qwen05b-v51-onnx-int4/` (`333,464,412` bytes total)
- **Preserved Historical Release ZIPs (SHA-256 verified):**
  - `RouteShield_NER_V5_Intelligent_Offline_Assistant.zip`
  - `RouteShield_NER_V5.1_Complete_Offline_Intelligence.zip` / `_Offline_AI_Model.zip` / `_Offline_Maps.zip`
  - `RouteShield_NER_V5.2_Complete_Working_Offline_Assistant.zip` / `_Offline_AI_Model.zip` / `_Offline_Maps.zip` (`OK`)
