# V6.5.0 — Runtime-remediation candidate

- Correct missing-asset handling and path isolation in the acceptance gateway; restrict production SPA fallbacks to declared views.
- Expose bundled hazard-model read generation to fresh deployment volumes without overriding existing local generations.
- Capture backend startup failures, retain acceptance evidence and update stale status-version assertion.
- No complete runtime or public-release qualification: missing dependencies, data and browser navigation policy.

# V6.4.1 — Targeted recheck

- Fix acceptance gateway health routing and offline audit query.
- Stop recognition on permission revocation and connectivity loss; cancel stale assistant requests.
- Protect synchronization and account-specific responses from session changes.
- Reject null/empty reroutes and duplicate pending reroutes.
- Add staging-only off-route and authorized recovery browser scenarios.
- Ten new controlled/loopback regression checks pass; no full release qualification.

## V6.3.0 — targeted remediation candidate

19 prior defect items received source or test-harness changes; missing original resources (BUG-0019) remain blocked. 18 isolated checks pass; full application, full audit and public release remain unqualified. See `docs/V63_REMEDIATION_AND_PROOF.md`.

# Changelog — RouteShield NER

All notable changes for each checkpoint are documented below.

## [6.0.0] — 2026-11-28 (`feature/v6-live-journey-intelligence`)

### Live Journey Intelligence, Route Preview, 14 Service Layers, ETA Weather & Public Release Qualification
- **Real-Time Moving Map & Waypoint-Preserving Rerouting ([`AppContext.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/AppContext.tsx), [`MapCanvas.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/MapCanvas.tsx), [`MapHomeView.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/MapHomeView.tsx)):**
  - Added 4 explicit camera modes (`heading_up`, `north_up`, `overview`, `free`) with user pan-to-free transition, floating `Recenter` button, 8° deadband-smoothed vehicle heading arrow, completed vs. remaining route split, and highlighted maneuver/preview edges.
  - Extracted shared `computeMultiLegRoute()` helper used by both `addStopToCoordinates` and `OFF_ROUTE` automatic recalculation so intermediate waypoints are preserved cleanly on deviations, with explicit active-route replacement confirmation (`pendingRouteReplace`).
- **Complete Route Preview & Upgraded Driving HUD ([`turnByTurn.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/turnByTurn.ts), [`RouteSheet.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/RouteSheet.tsx), [`JunctionDiagramSvg.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/JunctionDiagramSvg.tsx)):**
  - Added strictly isolated Complete Route Preview (`Prev`, `Play`/`Pause`, `Next`, `1x/2x/4x`, `Start live`, `Close`) backed by pure `computePreviewStepMetrics`, syncing map camera without touching live GPS or `WAITING_FOR_LOCATION` state.
  - Enhanced Driving HUD with `Pause`/`Resume`, distance travelled (`travelled / original`), speed (`km/h`), accuracy (`±m`), last fix age, clock ETA + honest `"Estimated arrival time — live traffic unavailable"` disclosure, OSM signal/stop/lane badges, and 5-choice offline setup modal (`OfflineSetupModal.tsx`).
- **14 Clustered Service Layers & Popups:** Added 13 toggleable essential-service overlays + mapped traffic signals layer with 5 scopes (`along_route`, `ahead`, `near_destination`, `nearby`, `viewport`), `Hide all`/`Restore`, native MapLibre clustering, and interactive facility cards (`Navigate`, `Add stop`, `Call`).
- **Corridor ETA Weather & Real OSM Junction Extraction ([`weather_service.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/weather_service.py), [`weatherClient.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/weatherClient.ts), [`build_v6_junctions_and_imagery.py`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/scripts/build_v6_junctions_and_imagery.py)):**
  - Added `POST /api/v1/weather/corridor` integrating Open-Meteo hourly forecasts indexed to checkpoint arrival ETAs with 15 min live cache, 6h stale cached fallback (`Cached weather (X min ago)`), and `null`-metric offline unavailability.
  - Extracted `882` real OSM junction control records from NER/Eastern PBFs (`GET /api/v1/offline-junctions`) and audited `32` corridor junctions for imagery (`0/32` direction-matched licensed street photos -> honest SVG topology diagram fallback; `GET /api/v1/offline-imagery`).
- **Retrained V6 Intent Model & Qualification Verification:**
  - Built leakage-free V6 splits (`train_v6`: 8,912, `val_v6`: 801, `test_v6_locked`: 552 -> **`98.70%` / `98.21%` / `98.19%`** across all 3 locked splits) with `get_weather_forecast` support across web & Android [`LocalAssistantEngine.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/main/java/in/routeshield/gnss/LocalAssistantEngine.kt).
  - Verified: `66/66` backend `pytest`, `59/59` Vitest (including `fast-check` property tests & download chaos), Chromium/Firefox/WebKit + cold zero-connectivity E2E + Dark/Light Axe (`0` critical/serious violations) + MP4 walkthrough, `10,000`-tick soak (`89.5 ms`, `+4.7 MB` RSS), Android `testDebugUnitTest assembleDebug` (`BUILD SUCCESSFUL`), `npm audit` `0`, `trivy` `0`, `gitleaks` `0` source secrets. Physical handset GNSS RF testing remains explicitly `BLOCKED`; qualified for Public Research & Demonstration Release only.

## [5.2.0] — 2026-11-28 (`feature/v5.2-real-assistant-remediation`)

### Real-Interface Failure Remediation, Streaming Provisioning, UI Redesign & Full E2E Verification
- **Reproduced & Resolved `DEGRADED_CONNECTION · 0 local places` Root Causes:**
  - Re-enabled permission-based first-launch setup in [`Dashboard.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/Dashboard.tsx) (`setSetupOpen(true)`) with explicit consent profiles in `OfflineSetupModal.tsx` (`Essential offline setup` ~35–48 MB / `Complete offline AI setup` + ~785 MB / `Set up later`).
  - Wired [`AppContext.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/AppContext.tsx) to `provisioningCoordinator.subscribe()`, `activatePack()`, and `removePack()`, triggering immediate `refreshPlacesIndex()` + deduplicated `loadAllEssentialPlacesMerged()` across multi-region packs so in-session provisioning updates `0 -> 11,267 local places` without page reload.
  - Added [`GET /api/v1/services/search`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/main.py) online fallback + PostGIS/JSON resolver so online users with 0 downloaded local places receive live road-sorted results with an inline offline-setup prompt, and raised default `NER_TILE_RATE_LIMIT` from `600` to `1500` so full 963-tile downloads finish cleanly without 429 stalls.
- **Connection Diagnostics & Plain-Language UX (`connectivityMode.ts`, `buildInfo.ts`, `sw.ts`, `SettingsView.tsx`):**
  - Decoupled internal diagnostics (`BACKEND_UNREACHABLE`, `RATE_LIMITED`, etc.) from plain-language UI labels (`Online`, `Offline`, `Connection interrupted`) and `LocalDatabaseState` (`missing` / `loading` / `ready` / `corrupt`).
  - Added `__APP_VERSION__` (`5.2.0`), `__BUILD_COMMIT__`, and `__BUILD_TIME__` injection (`vite.config.ts`), Settings -> About build version display, and non-destructive `SKIP_WAITING` Service Worker updates preserving offline packs.
- **Streaming SHA-256 & Responsive Assistant UI (`streamingSha256.ts`, `AssistantPanel.tsx`, `AppShell.tsx`):**
  - Replaced full-buffer hashing of large `.onnx` shards (`769.6 MB` `model_q4.onnx`) with incremental `64 KiB` FIPS 180-4 [`StreamingSha256`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/streamingSha256.ts) stream verification.
  - Redesigned [`AssistantPanel.tsx`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/components/AssistantPanel.tsx) (`flex-wrap` category chips, `0px` horizontal overflow, inline missing-DB/route/location recovery CTAs, interactive `View on map` / `Navigate` / `+ Add stop` / `Call` actions, collapsible `Developer details`) and eliminated 1280px header crowding in `AppShell.tsx`.
- **Conversational/Safety/Multi-Turn Grounding Across Web & Android (`localAiClient.ts`, `assistantTools.ts`, `LocalAssistantEngine.kt`):**
  - Routed greetings (`hi`, `Hello! Good morning`), gratitude, app-help questions, and out-of-domain prompts cleanly without triggering geographic place searches; added `no-route` disclosure + `compute_route` CTA and multi-turn `shortest_detour` / `take_me_there` / `add_waypoint` follow-ups.
- **Verification:** `64/64` backend `pytest` (`0` skipped), `55/55` Vitest (`12` files), `tsc --noEmit && vite build` (`27` Workbox entries), `32/32` (`100%`) deployed E2E tasks (`99.13%` / `98.21%` intent accuracy), 8/8 NER full-journey replays, Chromium/Firefox/WebKit + 20-step zero-connectivity E2E + MP4 walkthrough + Light/Dark Axe (`0` critical/serious), Browser Q4 ONNX cold offline verification, Phase 8 60-prompt model comparison, Android Gradle `testDebugUnitTest lintDebug assembleDebug` + `routeshield_api34` offline launch, `npm audit` (`0`), Semgrep (`0` app findings), Trivy (`0`), Gitleaks (`0` real secrets), and updated `graphify-out/`.

## [5.1.0] — 2026-11-28 (`feature/v5.1-complete-offline-intelligence`)

### Independent Audit Remediation (`V51-001` – `V51-024`), Cross-Platform ONNX Deployment & End-to-End Verification
- **Hybrid Assistant Intent Calibration, Ontology & Hallucination Firewall (`V51-001`..`V51-006`, `V51-017`):**
  - Replaced starving heuristic priorities in [`frontend/src/localAiClient.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/localAiClient.ts) so the trained classifier arbitrates open queries while strict safety rules remain scoped strictly to ERSS `112`, coordinates, explicit route confirmation, and proper nouns — improving deployed hybrid accuracy from `52.17%` (`480/920`) to **`99.13%` (`912/920`)** on `test_locked` and **`98.21%` (`495/504`)** on held-out `test_v51_locked` (`130/130 = 100%` on `safety_corpus_v51`).
  - Added [`verifyAssistantResponseFacts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/assistantTools.ts), `splitMultiIntentClauses` (sequential multi-clause execution with `AbortSignal`), strict service ontology (`charging_station` vs `fuel`, `hotel` vs `restaurant`, `car_repair`/`tyres`, `hospital` vs disclosed `clinic`), `resolveGeographicMention` (city-anchored queries such as `hotel near Shillong`), `requestedEntityName` exact-entity abstention, and active-step `get_next_maneuver`.
- **Single Persistent Provisioning State Machine, V5.1 Checksums & Streaming Delivery (`V51-007`..`V51-011`, `V51-023`, `V51-024`):**
  - Added [`frontend/src/provisioningCoordinator.ts`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/src/provisioningCoordinator.ts) (`CONSENT_REQUIRED -> STORAGE_CHECK -> QUEUED -> DOWNLOADING -> VERIFYING -> ACTIVATING -> SELF_TEST -> READY` + `PAUSED | RETRYING | FAILED | PARTIALLY_READY`) and explicit `OfflinePackageProfile` profiles in `OfflineSetupModal.tsx` & `offlineStorage.ts`.
  - Expanded `/api/v1/offline-places` (`version: "5.1"`) SHA-256 to cover all 20 place safety metadata fields plus national/state `emergency_contacts`, verified individual tile cache entries on readiness checks, added `_v5_data_dir()` `/opt/ner-v5-data` Docker volume fallback (`compose.yaml`), path-traversal-guarded `/api/v1/offline-slm/{file_path:path}` with [`SelectiveGZipMiddleware`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/ner/main.py#L226-L234) + `FileResponse`, and updated PWA manifest branding (`vite.config.ts`).
- **Cumulative Arc-Length Map Matching & Topological Service Discovery (`V51-012`..`V51-018`):**
  - Implemented `computeEdgeCumLengths` geodesic projection, dynamic forward kinematic matching envelope, and speed/loop jump guards in `turnByTurn.ts` plus `verifyFacilitySnapToRoad`, 3-state `fuelRangeStatus`, and `ServiceRankMode` in `routeServiceDiscovery.ts`.
  - All 8 NER state corridors (up to `521.71 km`) reach `100%` arrival with `<= 4 m` step distance error, `0` non-monotone drops, and `[10m, 990m]` unequal-segment projection accuracy `= 10 m`.
- **PyTorch LoRA Fine-Tuning, ONNX INT4/Q4 Conversion & Native Android Integration (`V51-019`..`V51-022`):**
  - Fine-tuned `Qwen/Qwen2.5-0.5B-Instruct` via PEFT LoRA (`37.50% -> 70.83%` intent accuracy, `95.83%` valid JSON, `0` phone leaks) and exported cross-platform ONNX INT4 GenAI (`data/v5/routeshield-qwen05b-v51-onnx-int4`, `333.5 MB`, `62.50%` at `315.1 ms`) and Browser Q4 ONNX (`data/v5/routeshield-qwen05b-v51-browser-onnx`, `785.5 MB`, verified loading & self-testing cleanly inside Chromium WASM `CacheStorage` with `Digest` + `Setup state: READY`).
  - Replaced the placeholder Android bridge with native [`OfflinePlacesRepository.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/main/java/in/routeshield/gnss/OfflinePlacesRepository.kt) (`ner_places_v5.sqlite`, `11,267` rows, stock Android framework SQLite fallback for missing `fts5`), [`LocalAssistantEngine.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/main/java/in/routeshield/gnss/LocalAssistantEngine.kt) (`onnxruntime-android:1.32.0`), and [`OfflineVoiceController.kt`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/android-gnss-companion/app/src/main/java/in/routeshield/gnss/OfflineVoiceController.kt) (`vosk-android:0.3.75`), verified live on `routeshield_api34` emulator with Wi-Fi and mobile data disabled.
- **Verification:** `62/62` backend `pytest` (`0` skipped), `49/49` Vitest (`11` files), `tsc --noEmit && vite build` (`27` Workbox precache entries), deployed evaluator (`99.13%` / `98.21%` / `130/130` safety), all 8 NER full-journey replays, Chromium/Firefox/WebKit cross-browser & cold-restart zero-connectivity E2E (`0` critical/serious Axe Light & Dark violations), Chromium WASM Browser ONNX Q4 E2E, Android Gradle `testDebugUnitTest lintDebug assembleDebug` (`BUILD SUCCESSFUL`), `routeshield_api34` offline emulator E2E, and clean extraction audit. Hardware physical-phone GNSS RF reception remains `BLOCKED` pending physical field test.

## [5.0.0] — 2026-11-28 (`feature/v5-intelligent-offline-navigation`)

### Complete Intelligent Offline Navigation, Essential Services & Local AI Assistant
- **Consolidated Guidance & 12-State Session Lifecycle (`turnByTurn.ts`, `offlineRouter.ts`, `RouteSheet.tsx`, `JunctionDiagramSvg.tsx`):**
  - Eliminated false `"Active guidance"` alongside `"No fix"`: entering guidance without a valid GPS fix now enforces `WAITING_FOR_LOCATION`, freezes automatic step completion, and offers explicit non-live maneuver preview (`Prev step` / `Next step`).
  - Replaced edge-by-edge turn spam and `"Unnamed NER road"` repetition with graph-topology junction consolidation (`Guwahati -> Imphal` `451` edges consolidated cleanly to `125` maneuvers across 19 verified `ManeuverKind`s, preserving OSM `highway_type`, `oneway`, `bridge`, `tunnel`, and `junction_bearings`).
  - Added topology-grounded `<JunctionDiagramSvg />`, forward-monotonic map projection (`[currentEdgeIdx .. +35]`) rejecting opposite-direction parallel/loop jumps, automatic local offline A* rerouting on confirmed `OFF_ROUTE` deviations (`AppContext.tsx`), advisory landmark confirmation (`Mark passed` without advancing GPS state), and isolated tunnel dead-reckoning / sample fix tools inside `Settings -> Simulation & Field Testing Tools`.
- **NER Essential Services, Offline Search & Emergency 112 (`essential_services.py`, `offlineSearch.ts`, `routeServiceDiscovery.ts`, `EmergencyModal.tsx`, `OfflineSetupModal.tsx`):**
  - Extracted **11,267** verified real OSM NER places across all 8 Northeast states + North Bengal connector (`data/v5/ner_places_v5.sqlite` `7.04 MiB` FTS5/R*Tree + `ner_essential_services.json` `7.20 MiB` + PostGIS `essential_services` + `/api/v1/offline-places` & `/api/v1/emergency-contacts`).
  - Added unified `OfflineSetupModal` consent-gated provisioning (`ner-all`: `963` vector tiles, `71,129` road edges, `11,267` essential places, official `112`/SDMA/SEOC numbers) verified via SHA-256 before activation.
  - Added typo/Devanagari/Hinglish offline search with proper-noun anti-hallucination guard, corridor-aware A* road-reachability hospital & fuel ranking (`unreachable_no_road` isolation detection), and offline `112 SOS` assistance modal.
- **Local AI Travel Assistant & Apple Silicon Benchmarking (`ml-assistant/`, `localAiClient.ts`, `assistantTools.ts`, `AssistantPanel.tsx`, `LocalAssistantBridge.kt`):**
  - Built strictly disjoint geographical & phrasing corpora (`train: 9,262`, `val: 830`, `test_locked: 920` across 9 unseen NER districts, `safety_corpus: 8`).
  - Trained balanced browser intent classifier (`routeshield-intent-clf-v5.json`, `1.125 MB`, **`95.54%` test accuracy / `0.9691` macro-F1** at `0.103 ms`) paired with 18 schema-validated tools, prompt/SQL-injection guard, route-mutation confirmation gate, and post-generation phone/fact verification gate (`verifyAssistantResponseFacts`).
  - Benchmarked `SmolLM2-360M-Instruct`, `Qwen2.5-0.5B-Instruct-4bit`, `Qwen3-0.6B-4bit`, `Qwen2.5-1.5B-Instruct-4bit` on Apple M2 MLX and LoRA fine-tuned `Qwen2.5-0.5B-4bit` (`38.33% -> 83.33%` unseen accuracy, `0` fabricated phones, `289.5 MB` fused package).
- **Verification:** `61/61` backend `pytest`, `42/42` Vitest (`10` files), `tsc --noEmit && vite build` (`26` Workbox entries), Android `gradle lintDebug testDebugUnitTest assembleDebug` (`BUILD SUCCESSFUL`), Hallmark `sloplint` (`0 FAIL, 0 REFLEX`), Playwright complete offline zero-connectivity & accessibility audit (`0` critical/serious Light & Dark `axe-core` errors, `0 px` overflow, `13` screenshots + MP4 walkthrough).

## [4.0.0] — 2026-11-27 (`feature/v4-complete-ui-reconstruction`)

### V4 Complete Frontend Reconstruction — Cartographic Field Instrument
- **Design System & Shell Overhaul (`AppShell`, `styles.css`, `tailwind.config.ts`, `ui.tsx`, `@fontsource/ibm-plex-sans`):** Eliminated the permanent `240 px` left sidebar in favor of a `48 px` horizontal top instrument bar on desktop (`Explore`, `Directions`, `Offline maps`, `Tracking`, `Reports`, `Operations`, `Settings`), single responsive `#global-place-search` omnibox, self-hosted `IBM Plex Sans` + `JetBrains Mono` typography, coordinated Light (`#E7EDF3` map / `#F7F8FA` UI) and Dark (`#0D1015` map / `#0F1217` UI) themes, and mobile `5`-tab bottom bar (`Map`, `Offline`, `Track`, `Report`, `More`) with safe-area padding.
- **Map-First Workspace & Mobile Sheet (`MapCanvas`, `MapHomeView`, `RouteSheet`):** Upgraded MapLibre `corridorStyle` with cased trunk/primary/local road hierarchy, high-contrast route casing, map-click origin/destination selection, collapsible `356 px` desktop route sheet (`396 px` map `FitRoute` padding), and a 3-state bottom sheet + quick filter chips on mobile.
- **Full-Width Specialized Workspaces (`OfflineMapManager`, `LocationAndTrackingView`, `OperationsView`, `FieldReporterPWA`, `SettingsView`):** Built full-height split Offline Map Library (GPU-composited `scaleX` progress bars, clickable 8-state SVG selector, `All`/`Installed`/`Available`/`Updates` filters), 7:5 Personal GPS Tracking + unified GNSS Sky Plot / C/N0 signal profile workbench (without purple QZSS color), 5-metric Operations console (`Active fleet SIMULATED 25`), guided 3-section Field Reporter PWA with outbox rail, and sticky-index Settings ledger.
- **Zero-Regression Backend, Worker & Offline Sync Fixes:**
  - `backend/ner/main.py` (`route()`): Evicted cached `RouteResponse` entries whose `valid_until <= datetime.now(UTC)` (`routeReadyMs` reduced to `285 ms` in Playwright E2E) with new regression test `test_route_cache_ignores_expired_valid_until`.
  - `frontend/src/offlineNavigationEngine.ts`: Deferred `buildOfflineGraphIndex` lazily on worker-capable browsers.
  - `frontend/src/db.ts` & `frontend/src/AppContext.tsx`: Added `rerunForced` chaining in `flushReports(force)` after login recovery, immediate `/api/v1/status` refresh on window `online`, `jobs.filter(completed)` pack activation, and `AbortError` suppression when user pauses downloads.
- **Verification (`sloplint`, `pytest`, `vitest`, Playwright, Gradle):** `58/58` backend `pytest` (`0` skipped against `ner_fresh`), `33/33` Vitest (`9` files), `tsc --noEmit && vite build` (`0` errors, `24` Workbox precache entries), Hallmark `sloplint.mjs --scope app --kept` (`0 FAIL, 0 REFLEX`, `handlers 115/117` with 2 dropped waivers recorded in `styles.css`), `0` critical/serious `axe-core` violations across Light/Dark, Chromium/Firefox/WebKit Playwright E2E + video walkthrough (`artifacts/v4-design/routeshield_v4_walkthrough.mp4`) + 20 screenshots (`artifacts/v4-design/after/`), and Android companion `gradle lintDebug testDebugUnitTest assembleDebug` (`BUILD SUCCESSFUL`). Physical GNSS phone RF reception remains unverified without physical hardware attached.

## [2.2.0-unslop-classic] — 2026-11-27 (`feature/unslop-classic-premium`)

### Unslop Nine-Pass Audit, Typography & Adversarial Hardening
- **Official Unslop Execution (`heydamir/unslop` `@620163e`, CC BY 4.0):** Executed systematic Spacing (`240 px` sidebar, `56 px` header, `4 px` rhythm), Color, Icons (`1.5` stroke), Copy (fixed sequential Field Reporter numbering `1 -> 2 -> 3`, short placeholders), Typography (added offline `@fontsource/jetbrains-mono` paired with `Inter`), Layout (resolved bottom-left legend vs `#global-place-search` overlap), Details (nested `12 px -> 8 px -> 6 px` radii), Visuals, and Motion (`--ease-unslop` cubic-bezier).
- **Resumable Checkpoint Fix & Hardcore Tests (`hardcoreAdversarial.test.tsx`):** Fixed `offlineStorage.ts` `AbortError` pause handler to flush `completedUrls` immediately before throwing so sub-batch pauses preserve progress; expanded automated frontend suite to `30/30` tests covering quota insufficiency, corrupted SHA-256/captive-portal rejection, 50% pause/resume hydration, mid-session permission revoke, GPS jumps, sleep recovery, and corrupt companion JSON.
- **Transformation Media & Documentation:** Added genuine `f6f14fc` BEFORE (`artifacts/unslop/before/`) and AFTER (`artifacts/unslop/after/`) screenshot comparisons, official redline Unslop Story Video (`artifacts/unslop/routeshield_unslop_story.mp4` with `unslop by @heydamir` attribution), and all 10 verification & design system reports in `docs/`.

## [2.1.0-classic-premium] — 2026-11-27 (`feature/classic-premium-navigation`)

### Classic Product Design, Dual Themes, Offline Navigation & Satellite Companion
- **Map-First Workspace Shell (`AppShell`, `MapHomeView`, `RouteSheet`, `OperationsView`, `SettingsView`):** Replaced multi-panel hackathon chrome with a restrained Slate & Deep Navy light theme and true Charcoal Dark (`#101318`) theme (`ThemeProvider` with synchronous no-flash initialization and zero CSP `unsafe-inline` scripts), collapsible left navigation rail and desktop directions panel, compact mobile bottom sheet + tab bar, offline place/hub/coordinate search (`placeSearch.ts`), and 2-route comparison cards leading into simplified turn-by-turn guidance.
- **Resumable Offline Downloader & Readiness Checker (`offlineDownloadManager.ts`, `offlineStorage.ts`, `OfflineMapManager.tsx`, `sw.ts`):** Added one-tap all-NER / corridor / state downloads with bounded concurrency, HTTP `429`/`503` `Retry-After` recovery, Pause/Resume/Retry/Cancel controls, valid empty-edge 0-byte `.pbf` handling, IndexedDB tile checkpoint preservation, SHA-256 routing graph validation, and an explicit 5-point Offline Readiness diagnostic.
- **Personal GPS Tracking, Genuine Satellite Sky Plot & Android Companion (`v2.1.0-satellites`):** Added stationary GPS jitter filtering (`< 3.5 m`), pause/resume/stop controls, live accuracy ring & polyline, and honest empty browser sky plots (`SatelliteSkyPlot.tsx`, `satelliteDiagnostics.ts`) supporting imported Android Companion JSON diagnostics (`IRNSS`/`NavIC`, `GPS`, `GALILEO`, `GLONASS`, `BEIDOU`). Physical GNSS hardware RF reception remains explicitly `BLOCKED` until outdoor smartphone field testing.
- **Verification:** `27/27` Vitest (`7` files), `57/57` backend pytest (`0` skipped against `ner_fresh`), `0` critical/serious `axe-core` Light & Dark violations, Chromium/Firefox/WebKit visual parity, Android 14 emulator E2E pass, `gitleaks` & `semgrep` (`452` rules, `82` files) clean.

## [2.0.0-public] — 2026-11-27 (`dev/public-release`)

### Security & Zero-Trust Hardening
- **`PUBLIC-001`:** Authenticated and owner-scoped `GET /api/v1/telemetry/live` with `Cache-Control: no-store`.
- **`PUBLIC-002`:** Required authenticated operator roles (`Field Engineer`, `Driver`, `Dispatcher`, `Reviewer`, `Administrator`) on `POST /api/v1/incidents`, binding `reporter_username` & `submission_channel` server-side.
- **`PUBLIC-003`:** Added PostgreSQL `users` and `user_sessions` tables (migration `004`), persistent `jti` revocation across restarts/workers, `token_version` rotation, session key rollover (`NER_SESSION_SECRETS`), and `POST /api/v1/users/{username}/status` user suspension/revocation.
- **`PUBLIC-004`:** Eliminated deterministic username salts; enforced unique CSPRNG 16-byte salts per user with OWASP scrypt `N=131072` in production (`maxmem=256MiB`) and strict `< 32`-byte / placeholder secret rejection.
- **`PUBLIC-008`:** Bounded LRU eviction (`max_keys=10,000`) on `SlidingWindowLimiter`, trusted-proxy-gated `client_ip()` extraction, PG-backed distributed auth failure lockout, endpoint-wide throttling (`/tiles`, `/offline-graph`, `/telemetry`, `/incidents`, `/route`), and per-IP/global WebSocket limits.
- **`PUBLIC-009`:** Enforced SHA-256 verification against committed `data/hazard_manifest.json` before model deserialization; added pickle-free `skops` artifact (`hazard_bundle.skops`) with explicit type allowlist (`max_abs_diff = 2.22e-16` vs `hazard_bundle.joblib`).
- **`PUBLIC-013`:** Added `registered_devices` enrollment, operator ownership checks, and monotonic `seq_no` / timestamp anti-replay enforcement on `POST /api/v1/telemetry`.
- **`PUBLIC-014`:** Synchronized frontend `sessionStorage` operator sessions across dashboard and field reporter PWA with Sign-Out revocation, 401 expiry recovery preserving offline drafts, and `ownerUsername`-scoped IndexedDB outbox.

### Routing, Offline Integrity, Android, Ops & Licensing
- **`PUBLIC-005`:** Versioned offline vector tile caches (`ner-tiles-gen-{gen}-{region}-r{rev}`) with atomic verification/promotion, obsolete cache GC, and stale-pack UI warnings.
- **`PUBLIC-006`:** Added `via`-way & `restriction:hgv` OSM turn-restriction parsing (`12` real NER-footprint restrictions imported into PostGIS: `9` node-via + `3` way-via) and full multi-way `osm_ids` array parity across server A* and browser Web Worker A*.
- **`Launch Qualification Fixes`:** Fixed Copernicus GLO-30 half-pixel boundary fallback for `71,129 / 71,129` (`100%`) DEM coverage, fixed `RoadRecord.wkb` in `--export-midpoints`, added Open-Meteo HTTP 429 retry/backoff, added PostgreSQL `rate_limit_buckets` (`005_*.sql`) for multi-worker distributed rate limiting, added self-hosted `/api/v1/boundaries/districts` GeoJSON + explicit Vite MapLibre worker bundling (`setWorkerUrl`), fixed non-root Caddy container hardening (`DS-0002`), and fixed attribution WCAG link-in-text-block contrast.
- **`PUBLIC-007`:** Added singleflight request coalescing + revision-keyed bounded LRU route caching cleanly eliminating concurrent route 503 overload.
- **`PUBLIC-010`:** Completed Gradle project (`settings.gradle.kts`, `build.gradle.kts`, `AndroidManifest.xml`, `MainActivity.kt`, `TelemetryPacketValidator.kt`, JUnit tests); verified APK compilation (`assembleDebug`) & unit tests (`testDebugUnitTest`). Physical GNSS hardware remains `BLOCKED`.
- **`PUBLIC-011` & `PUBLIC-012`:** Added isolated backup/restore + corrupt-dump verification (`scripts/backup_and_restore.sh`), advisory-locked migration runner (`scripts/migrate.py`), and PostgreSQL CI job (`.github/workflows/ci.yml`).
- **`PUBLIC-015` & `PUBLIC-016`:** Added deterministic road midpoint export (`--export-midpoints`), `Apache-2.0` `LICENSE`, harmonized `geoBoundaries CC BY 4.0` licensing, `PRIVACY_POLICY.md`, `TERMS_OF_USE.md`, `SECURITY.md`, `DATA_LICENSES.md`, `ATTRIBUTION.md`, and `THIRD_PARTY_NOTICES.md`.
- **`Stage 2` & `Stage 14`:** Added production TLS Caddy profile (`deploy/caddy/Caddyfile.prod`, `compose.prod.yaml`), `/healthz`, `X-Request-ID`, structured JSON request logs, and cache/rate counters in `/api/v1/system/metrics`.

## [1.0.0-rc] — 2026-11-27 (`5f2f40b` on `dev/routeshield-ner`)
- Full 8-state NER OSM/DEM/COOLR ingestion (`71,129` road edges), calibrated Random Forest hazard model (`ROC-AUC 0.9395`, `PR-AUC 0.8901`), multi-mode routing, offline Web Worker navigation, 7-role RBAC, and Docker Compose baseline.

## [0.1.0-baseline] — Baseline Checkpoint (`bcd35d6` on `main`)
- Initial proof-of-concept corridor routing and PWA prototype.

## 6.2.1 — Local verification and corrective source candidate

See `docs/V621_FIVE_PASS_AUDIT.md`. Five repeated available checks passed; full integration and public release remain blocked.

## 6.4.0 — scoped remediation candidate
See docs/V64_REMEDIATION_AND_PROOF.md. No public-release qualification.


## V6.5.1 scoped provisioning remediation

See `docs/V651_REMEDIATION.md` and `artifacts/v651/`. Scoped verification passes 106 checks; full runtime remains blocked.
