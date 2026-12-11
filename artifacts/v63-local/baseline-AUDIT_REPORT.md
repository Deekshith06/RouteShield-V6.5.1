# RouteShield NER V6.2.1 — Read-only targeted audit (INCOMPLETE)

Archive: `RouteShield_NER_V6.2.1_Five_Pass_Remediation.zip`
SHA-256: `3f7a1d90170aeb7219715b6c77490e311edd3cc5623ad757ba68cc379085a66f`
ZIP integrity: PASS
Archive files: 729. Inventory-classified source/test/config candidates: 217, 57,985 physical lines (heuristic, includes configuration).

The original Mac repository and Git history are unavailable; this is an extracted archive. No production source was changed. The requested three complete manual reviews are **not complete**. The coverage CSV records 20 targeted files with examined ranges; all other files remain not reviewed. Automated inventory does not constitute reading. No file is certified as reviewed three times. Findings below distinguish isolated runtime reproduction, static source evidence and missing resources.

## Observed test results

- SHA-256 matches supplied sidecar; ZIP integrity passes.
- Resource preflight: SQLite integrity OK, 11,267 places, no bundled data failures, 20 missing external files, exit 1.
- Frontend production build: exit 2, missing Vite/PWA type definitions (dependencies not installed).
- Backend pytest collection: exit 2, 16 collection errors including missing asyncpg. No backend tests executed.
- Isolated strict TypeScript compilation of weatherClient and connectivityMode succeeded. Five controlled observations reproduced (see evidence). They are not live browser integration tests.
- Docker/PostGIS, full live preview, physical GNSS, Android model, full browser model, security scans and complete three-pass source inspection: NOT RUN/BLOCKED.

## Findings

20 findings, including implementation defects, integration gaps, test weaknesses and distribution blockers. Severity counts: P0: 0, P1: 8, P2: 10, P3: 2, P4: 0. These counts are not an exhaustive defect count.

### BUG-0001 — Health endpoint routed to SPA in development/default gateway (P1)

**File/line:** `frontend/vite.config.ts; frontend/Caddyfile` — 14–20; 23–37

**Function:** proxy / @api

**Original relevant code (excerpt):**
```text
proxy = { "/api": ..., "/ws": ... }; @api path /api/* /ws/* /docs /redoc /openapi.json
```

**Root cause / actual behavior:** Neither forwards /healthz; default Caddy falls through to index.html. Production Caddy already includes /healthz.

**Expected behavior:** Health requests reach backend and receive its JSON.

**Recommended correction (not applied):** Add /healthz to both proxy matchers; preserve auth.

**Regression / reproduction:** Stop backend and assert health is not a 200 HTML shell; start backend and assert JSON.

**Evidence / confidence:** Confirmed configuration omission; default Caddy fallback visible in source; deployment not run.

### BUG-0002 — Health probe accepts HTML as healthy (P1)

**File/line:** `frontend/src/connectivityMode.ts` — 159–180

**Function:** probeApiHealth

**Original relevant code (excerpt):**
```text
return { ok: res.ok, latencyMs, httpStatus: res.status, timedOut: false };
```

**Root cause / actual behavior:** Checks status only, not backend health schema.

**Expected behavior:** Only valid healthy backend responses count as reachable.

**Recommended correction (not applied):** Validate content type and JSON shape including status and db; distinguish reachability vs readiness.

**Regression / reproduction:** Return 200 HTML, 200 degraded JSON and valid healthy JSON; assert proper results.

**Evidence / confidence:** Executed actual compiled TS with controlled 200 HTML: ok=true.

### BUG-0003 — Browser microphone forbidden by both deployment policies (P1)

**File/line:** `frontend/Caddyfile; deploy/caddy/Caddyfile.prod` — 6; 15

**Function:** Permissions-Policy

**Original relevant code (excerpt):**
```text
microphone=()
```

**Root cause / actual behavior:** Gateway forbids microphone use while assistant exposes push-to-talk.

**Expected behavior:** Voice input can request permission on supported authorized clients.

**Recommended correction (not applied):** Use microphone=(self) if voice input is intended; keep camera disabled; enforce explicit user activation.

**Regression / reproduction:** Serve app through gateway; verify policy and real permission prompt; deny and ensure text fallback.

**Evidence / confidence:** Confirmed conflicting configuration; native browser permission not exercised.

### BUG-0004 — Weather forecasts for active navigation anchored to original route start (P1)

**File/line:** `frontend/src/AppContext.tsx` — 1419–1441

**Function:** refreshCorridorWeather

**Original relevant code (excerpt):**
```text
checkpoints.push({ label: `${origin} / Start`, ... eta_offset_sec: 0 }); ... eta_offset_sec: Math.round(totalEta)
```

**Root cause / actual behavior:** Always starts at origin with full duration even after travelling; GPS used only without route.

**Expected behavior:** Weather for current position and upcoming checkpoints uses remaining travel times.

**Recommended correction (not applied):** Compute current matched progress, skip passed checkpoints, calculate ETA from remaining edge durations.

**Regression / reproduction:** Replay halfway through unequal-duration route; verify request coordinates and destination ETA.

**Evidence / confidence:** Static source finding; integrated runtime not run

### BUG-0005 — No periodic weather refresh on unchanged route (P2)

**File/line:** `frontend/src/AppContext.tsx` — 1456–1472

**Function:** weather refresh effect

**Original relevant code (excerpt):**
```text
if (!contextChanged && now - weatherRefreshThrottleRef.current < 15_000) return;
```

**Root cause / actual behavior:** Throttle is not a timer; dependencies may never change while stationary/preview.

**Expected behavior:** Refresh periodically when online, even without position or route changes.

**Recommended correction (not applied):** Add bounded interval with cleanup, current context and abort; refresh only after TTL.

**Regression / reproduction:** Fake clock: same route and position for 20 min; verify scheduled refresh.

**Evidence / confidence:** Static source finding; integrated runtime not run

### BUG-0006 — Stale forecast accepted for a later departure (P1)

**File/line:** `frontend/src/weatherClient.ts` — 78–99

**Function:** readCachedCorridorWeather

**Original relevant code (excerpt):**
```text
const ageMs = Date.now() - Date.parse(parsed.generated_at_iso || "");
```

**Root cause / actual behavior:** Only envelope age and relative offset checked; absolute forecast hour and issued-at age ignored. Backend regenerates envelope on cached response (weather_service.py:229).

**Expected behavior:** Only matching forecast hours with acceptable per-checkpoint age appear as usable.

**Recommended correction (not applied):** Check issued_at_iso and expected absolute forecast bucket; retain unavailable state for expired checkpoints.

**Regression / reproduction:** Cache seven-hour-old checkpoint in freshly generated envelope; reject it.

**Evidence / confidence:** Executed compiled TS: seven-hour-old checkpoint accepted=true (controlled fixture).

### BUG-0007 — Aborted forecast request resolves cached result (P3)

**File/line:** `frontend/src/weatherClient.ts` — 109–135

**Function:** fetchCorridorWeather

**Original relevant code (excerpt):**
```text
catch { return readCachedCorridorWeather(requested); }
```

**Root cause / actual behavior:** Abort falls into generic network fallback; caller AppContext currently guards stale state, but helper contract inconsistent.

**Expected behavior:** Aborted requests return null or propagate AbortError consistently.

**Recommended correction (not applied):** Check signal.aborted at entry and catch; preserve fallback only for actual failure.

**Regression / reproduction:** Abort request with valid cache and assert null.

**Evidence / confidence:** Executed compiled TS: aborted request returns cached value=true.

### BUG-0008 — Authoritative empty junction/image update never clears cache (P2)

**File/line:** `frontend/src/weatherClient.ts` — 158–190

**Function:** syncOfflineJunctionsAndImagery

**Original relevant code (excerpt):**
```text
Array.isArray(data.junctions) && data.junctions.length > 0
```

**Root cause / actual behavior:** Length guard ignores valid empty arrays; backend also represents missing assets as 200 empty (main.py:1496–1517), so absence and authoritative deletion are ambiguous.

**Expected behavior:** Keep old data only for unavailable source; valid empty revision replaces old records.

**Recommended correction (not applied):** Return explicit unavailable vs valid-empty versioned status from backend; replace cache for verified empty update.

**Regression / reproduction:** Seed old record, send valid empty revision, assert no old record; missing dataset must remain unavailable.

**Evidence / confidence:** Executed compiled TS: both old junction and imagery retained after 200 empty responses.

### BUG-0009 — Connectivity classifiers disagree on identical service failure (P2)

**File/line:** `frontend/src/connectivityMode.ts` — 43–57; 109–118

**Function:** classifyConnectivityMode / diagnoseConnection

**Original relevant code (excerpt):**
```text
consecutiveFailures >= 2 ? "OFFLINE" : ... versus ... && params.offlineReady
```

**Root cause / actual behavior:** Two implementations encode different meanings of offline and readiness.

**Expected behavior:** Same inputs use shared connectivity semantics.

**Recommended correction (not applied):** Separate network reachability from resource readiness; derive both displays from one state machine.

**Regression / reproduction:** Two failed probes, internet available, offline resources missing.

**Evidence / confidence:** Executed actual TS: OFFLINE versus DEGRADED_CONNECTION.

### BUG-0010 — Reconnect probe can overwrite newer offline state (P2)

**File/line:** `frontend/src/AppContext.tsx` — 600–617

**Function:** online/offline effect

**Original relevant code (excerpt):**
```text
probeApiHealth(2500).then(({ ok, latencyMs }) => { setConnectivityMode(... navigatorOnline: true ...) })
```

**Root cause / actual behavior:** Asynchronous probe not invalidated when offline event fires or component unmounts.

**Expected behavior:** Older response cannot overwrite current network state.

**Recommended correction (not applied):** Use request generation and AbortController; invalidate on offline and unmount.

**Regression / reproduction:** Trigger online, trigger offline before probe resolves, then resolve success; state remains offline.

**Evidence / confidence:** Static source finding; integrated runtime not run

### BUG-0011 — Moving preview route split only changes at maneuver boundaries (P2)

**File/line:** `frontend/src/components/MapHomeView.tsx` — 194–203; 222–244

**Function:** previewPosition / completedRoute

**Original relevant code (excerpt):**
```text
const splitIdx = previewActive ? ... steps[previewStepIndex]?.startEdgeIndex ...
```

**Root cause / actual behavior:** Marker follows fractional sample, route coloring uses whole maneuver index, live coloring only whole edge.

**Expected behavior:** Completed and remaining polylines meet at actual preview/matched position.

**Recommended correction (not applied):** Split current edge at physical fraction; use previewPosition.edgeIndex/edgeFraction and live progress fraction.

**Regression / reproduction:** Sample middle of long maneuver; verify split endpoint matches marker and lengths sum.

**Evidence / confidence:** Static source finding; integrated runtime not run

### BUG-0012 — Ahead filter includes already travelled part of current road (P2)

**File/line:** `frontend/src/components/MapHomeView.tsx` — 267–292

**Function:** servicesGeoJson

**Original relevant code (excerpt):**
```text
buildCorridorSegments(activeRouteEdges.slice(startEdgeIdx))
```

**Root cause / actual behavior:** Entire current edge included; long edges can show already passed POIs, no route-projection direction test.

**Expected behavior:** Ahead means forward of verified current progress; no fix is explicitly planned-origin mode.

**Recommended correction (not applied):** Clip first edge at matched fraction and evaluate POI projection/access approach.

**Regression / reproduction:** Place facilities behind/ahead on same long edge and verify scope.

**Evidence / confidence:** Static source finding; integrated runtime not run

### BUG-0013 — Traffic controls ignore chosen map scope (P3)

**File/line:** `frontend/src/components/MapHomeView.tsx` — 317–331

**Function:** trafficSignalsGeoJson

**Original relevant code (excerpt):**
```text
offlineJunctions.filter((j) => j.control_type === ...).map(...)
```

**Root cause / actual behavior:** Only category filter, no scope or viewport in dependencies.

**Expected behavior:** Traffic layer obeys same advertised selected scope.

**Recommended correction (not applied):** Apply shared spatial scope predicate to junction records and update dependencies.

**Regression / reproduction:** Select near destination and route scope; remote traffic controls excluded.

**Evidence / confidence:** Static source finding; integrated runtime not run

### BUG-0014 — Licensed junction photo metadata displayed without photo (P2)

**File/line:** `frontend/src/components/RouteSheet.tsx` — 277–287

**Function:** preview rendering

**Original relevant code (excerpt):**
```text
<div ...>Verified junction reference</div> ... {pStep.verifiedPhoto.source}
```

**Root cause / actual behavior:** Branch renders source/license/date only, not an image.

**Expected behavior:** When a verified usable photo exists, show it or clearly say it cannot be loaded.

**Recommended correction (not applied):** Render trusted local asset with integrity-verified URL, alt text and fallback; no fabricated image.

**Regression / reproduction:** Inject licensed test image in isolated fixture; assert decoded image and fallback on failure.

**Evidence / confidence:** Static conditional feature gap; actual package lacks imagery manifest.

### BUG-0015 — Acceptance script toggles default-enabled services off (P2)

**File/line:** `scripts/verify_v62_acceptance.mjs; frontend/src/AppContext.tsx` — 359–363; 410

**Function:** run / serviceLayers initial state

**Original relevant code (excerpt):**
```text
click nearby-chip-hospitals; click nearby-chip-fuel
```

**Root cause / actual behavior:** Both categories now default true; blind toggle can disable rather than enable.

**Expected behavior:** Explicitly enable categories and assert visible real features.

**Recommended correction (not applied):** Inspect pressed/checked state, enable only when off, assert map-rendered IDs.

**Regression / reproduction:** Run fresh profile with default true and false; both must finish with markers visible.

**Evidence / confidence:** Static source finding; integrated runtime not run

### BUG-0016 — Live navigation test still supplies one sample fix (P1)

**File/line:** `scripts/verify_v62_acceptance.mjs` — 446–456

**Function:** run

**Original relevant code (excerpt):**
```text
click Inject controlled sample trace fix; screenshot
```

**Root cause / actual behavior:** No complete sequence, movement or arrival assertion.

**Expected behavior:** Complete controlled moving trace and assert actual progress and map movement.

**Recommended correction (not applied):** Replay timestamped independent trace through real UI, assert each step and arrival.

**Regression / reproduction:** Mutation test frozen marker must fail.

**Evidence / confidence:** Static source finding; integrated runtime not run

### BUG-0017 — Offline acceptance still does not prove fresh generative inference (P1)

**File/line:** `scripts/verify_v62_acceptance.mjs` — 487–515

**Function:** run

**Original relevant code (excerpt):**
```text
offTxt.includes('11,267 local places'); ... hdr.includes('Online')
```

**Root cause / actual behavior:** Checks count, abstention and header only; no per-request inference, actual retrieved IDs or refresh evidence.

**Expected behavior:** Verify real new responses, actual inference tier, valid tool results and network refresh.

**Recommended correction (not applied):** Instrument request IDs and runtime inference; assert actual retrieval and updated forecast timestamps.

**Regression / reproduction:** Disable model and assert conversational gate fails; block weather refresh and assert reconnect gate fails.

**Evidence / confidence:** Static source finding; integrated runtime not run

### BUG-0018 — Acceptance script unconditionally fails even after all recorded checks pass (P2)

**File/line:** `scripts/verify_v62_acceptance.mjs` — 530–546

**Function:** run

**Original relevant code (excerpt):**
```text
throw new Error('Release gate incomplete: ...');
```

**Root cause / actual behavior:** Deliberate fail-closed safeguard, but no path to successful software-only acceptance.

**Expected behavior:** Separate software gate from field/hardware gates; no false release clearance.

**Recommended correction (not applied):** Replace unconditional throw with explicit required gate matrix; use distinct outcomes for software vs public/field release.

**Regression / reproduction:** Synthetic all-software-pass + physical-blocked report yields qualified software result only.

**Evidence / confidence:** Confirmed source; intentional safeguard, classify as test-harness improvement rather than product bug.

### BUG-0019 — Model and junction resource packages absent (P1)

**File/line:** `data/v5/assistant_v51_onnx_manifest.json; scripts/check_v62_resources.py` — script 39–51

**Function:** main

**Original relevant code (excerpt):**
```text
if not p.is_file(): missing.append(rel)
```

**Root cause / actual behavior:** 18 model files and two metadata files absent; archive does not supply full browser/native generative runtime assets.

**Expected behavior:** Complete resources available through documented verified installation.

**Recommended correction (not applied):** Recover exact artifacts or obtain separately versioned authorized packages; retain lightweight fallback.

**Regression / reproduction:** Run full preflight and cold local model inference from freshly provisioned archive.

**Evidence / confidence:** Executed preflight: 20 missing external artifacts; SQLite 11,267 and bundled integrity pass; exit 1.

### BUG-0020 — Offline TTS may use unknown remote/default voice (P2)

**File/line:** `frontend/src/offlineVoice.ts` — 77–92

**Function:** speakSafely

**Original relevant code (excerpt):**
```text
if (isOffline && voices.length > 0 && !localVoice) return false;
```

**Root cause / actual behavior:** Empty voice list bypasses offline guard; speech synthesis may select an unverified default.

**Expected behavior:** Offline mode uses only verified local voice or visual fallback.

**Recommended correction (not applied):** If offline and no verified localVoice, return false and retry after voiceschanged; use actual operating mode where available.

**Regression / reproduction:** Mock empty voices with offline connection; assert synth.speak not called.

**Evidence / confidence:** Static source finding; integrated runtime not run

## Missing features and release blockers

- Actual browser and Android conversational model package: missing manifest-listed files; native intent classifier is not equivalent to conversational inference.
- Junction and imagery metadata missing. Actual photograph coverage not established; no invented photographs.
- Full regional road graph/tiles and PostGIS provisioning not verified from this archive.
- Full origin-to-destination browser replay, actual marker rendering, weather refresh, native Safari, Android physical GNSS: not executed.
- Full dependency build and backend regression blocked.
- Full security and public release qualification not performed.

**Release decision: NO-GO for unqualified public release.** This is a partial audit report, not a repaired distribution or certification. Complete all outstanding coverage and runtime tests before release.
