# ROUTESHIELD NER V6.2 — COMPLETE LIVE APPLICATION REPAIR, ZERO-SKIP FEATURE VERIFICATION AND PUBLIC RELEASE QUALIFICATION

## 1. Critical Owner Rejection

The owner has rejected the V6.1 release because the live application preview does not demonstrate working functionality across the requested features.

Stop producing completion reports, screenshot galleries and isolated successful test results as substitutes for a working application.

Act as a Principal Software Engineer, Navigation Engineer, GIS Engineer, AI/ML Engineer, Android Engineer, Senior SDET, Site Reliability Engineer and independent release auditor.

Your task is to repair every existing feature, connect it to the actual running application, install every required resource and verify the complete system through normal user interactions.

Do not introduce another unrelated UI redesign.

Do not unnecessarily train additional models.

Do not mark the release complete until all applicable functionality has been demonstrated.

## 2. Repository and Baseline

Repository:

`/Users/deekshith/Downloads/Chrome/ner-logistics 2`

Current branch:

`feature/v6.1-actual-runtime-remediation`

Reported HEAD:

`20fbe9b`

Create:

`feature/v6.2-complete-live-application`

Previous release:

`RouteShield_NER_V6.1_Actual_Working_Public_Demo.zip`

Independently verified SHA-256:

`c47ac2b7e204fd58a15ef1cd723bc09e8aa0b5731a8f55010a63c40f70d1c843`

Preserve all previous branches, release archives, original datasets, trained models and meaningful tests.

## 3. Mandatory Independent Audit Findings

The actual V6.1 archive was inspected and contains the following defects or verification gaps:

- Required data/v5 directory missing from the main release archive.
- Browser Q4 conversational model weights not included.
- Complete offline geographic resources not bundled.
- Browser-facing essential-services JSON dataset missing.
- Reported clean-room environment required externally copied datasets.
- Walkthrough MP4 absent from the uploaded ZIP.
- Facility popup acceptance check returned false.
- Settings revision acceptance check returned false.
- Native Safari verification was blocked.
- 27 WebSocket handshake errors were recorded.
- Complete route preview test checks at most 25 Next clicks.
- Preview test passes when only one step advances.
- Live navigation test supplies a single controlled location fix.
- Assistant tests rely on broad conversation-history keyword matching.
- Cold-start AI readiness can rely on previously stored verification metadata.
- Main acceptance script can finish successfully even when recorded feature checks are false.
- Actual sustained application soak lasted only 90 seconds.

Reproduce and resolve every actionable finding.

Do not dismiss these issues because previous backend or frontend unit tests passed.

## 4. Phase 0 — Start the Complete Real Application

Do not use a static HTML preview, screenshot gallery or isolated frontend mockup.

Start the actual integrated system:

- React frontend.
- FastAPI backend.
- PostgreSQL.
- PostGIS.
- Routing engine.
- MapLibre.
- Geographic data services.
- Weather services.
- WebSocket telemetry.
- Offline resource server.
- Local AI inference runtime.

Inspect actual dependencies, configuration, environment variables and listening ports.

Verify the existing database and geographic generation.

Locate the missing geographic datasets and AI models from the preserved project resources.

Create a reproducible setup script that provisions the entire application.

The setup must not depend on undocumented developer-only directories.

Expose the actual locally running application at a verified local URL.

Open that URL in the real browser.

Check that the frontend, backend, service worker and application revision match.

## 5. Phase 1 — Repair the Public Release Distribution

The V6.1 archive is not a complete standalone distribution.

Recover and verify:

- Complete road graph.
- Required map resources.
- Essential-services SQLite database.
- Browser-compatible place database.
- Emergency contacts.
- Junction dataset.
- Geographic boundaries.
- Hazard models.
- Intent classifier.
- Fine-tuned conversational model.
- ONNX model files.
- Tokenizer.
- Required WASM runtime.
- Optional speech model.

Preserve the actual trained weights.

Provide separate resource packages when necessary.

Create a unified signed or otherwise trusted manifest containing:

- Resource name.
- Version.
- Download location.
- Actual file size.
- SHA-256.
- Dependencies.
- Runtime compatibility.
- Licensing information.

Install resources through one documented workflow.

Never silently copy missing files from another development directory during clean-room verification.

## 6. Phase 2 — Repair the Broken Acceptance Framework First

Inspect:

`scripts/verify_v61_acceptance.mjs`

Replace superficial Boolean checks with strict assertions.

Every mandatory failed assertion must cause a nonzero process exit.

Generate a requirements register with the following statuses:

- PASS.
- FAIL.
- BLOCKED.
- NOT RUN.
- NOT APPLICABLE.

Never convert FAIL, BLOCKED or NOT RUN into PASS.

Remove inappropriate success conditions such as:

- A button exists.
- A screenshot was captured.
- A query contains a keyword.
- The application header says Online.
- A cache directory exists.
- At least one preview step advanced.

Replace them with assertions against actual functional outcomes.

Use independent geographic and routing oracles where practical.

Prove that the tests detect intentionally broken functionality before accepting the repaired implementation.

## 7. Phase 3 — Repair WebSocket Connections

The archived acceptance report contains 27 handshake errors returning HTTP 200 for `/ws/telematics`.

Inspect the test proxy and production gateway.

Verify:

- HTTP Upgrade handling.
- Connection headers.
- WebSocket forwarding.
- Authentication.
- Reconnection.
- Subscription lifecycle.
- Message delivery.
- Duplicate connections.
- Stale telemetry.
- Device ownership.

Use the actual production-equivalent gateway for browser verification.

Do not route WebSocket requests to the frontend HTML fallback.

Verify an actual HTTP 101 upgrade followed by valid telemetry frames.

Test disconnection and reconnection.

Clearly distinguish simulated fleet telemetry from authorized real devices.

## 8. Phase 4 — Make Every Map Feature Visible and Interactive

Inspect:

- frontend/src/MapCanvas.tsx
- frontend/src/components/MapHomeView.tsx
- frontend/src/AppContext.tsx
- frontend/src/serviceLayersCatalog.ts

Verify the entire geographic data-to-rendering pipeline.

The packaged Android database contains 11,267 records, including:

- 880 hospitals.
- 598 fuel stations.
- 3,206 clinics.
- 447 pharmacies.
- 8 EV charging stations.
- 3 ordinary public telephones.
- 2 emergency telephones.
- 269 police stations.
- 40 fire stations.

Use actual geographic records.

Display all existing supported service categories through independent map controls.

Repair:

- Missing sources.
- Incorrect filters.
- Marker visibility.
- Cluster expansion.
- Missing icons.
- Coordinate errors.
- Incorrect layer ordering.
- Style reload problems.
- Theme-switch regressions.
- Viewport filtering.
- Route corridor filtering.
- GPS-independent map search.

Do not silently fall back to displaying unrelated facilities when route context is missing.

Investigate the arbitrary 1,200-record rendering cap.

Use spatial indexing, viewport-aware loading or clustering to avoid silently excluding relevant facilities.

Test each category in a geographic area independently known to contain matching records.

For every layer, verify actual rendered features, not merely enabled controls.

Click real map markers and verify facility details.

Every available action must work:

- View on map.
- Navigate here.
- Add stop.
- Copy location.
- Call recorded contact.

Do not invent missing facilities or telephone numbers.

## 9. Phase 5 — Complete Interactive Route Preview

Repair route preview from origin to destination.

Mandatory route:

Guwahati to Imphal.

Use the actual route and actual generated maneuver count.

Do not hardcode 78 or 125 steps.

Implement and verify:

- Play.
- Pause.
- Restart.
- Previous.
- Next.
- Playback speeds.
- Route overview.
- Current preview position.
- Upcoming junction.
- Direction of travel.
- Completed route.
- Remaining route.
- Remaining kilometres.
- Remaining estimated duration.
- Planned arrival time.
- Junction diagrams.
- Relevant service markers.

When Next is clicked, the actual map camera must focus on the next maneuver.

When Previous is clicked, the map must return to the correct previous maneuver.

During playback, display a clearly labelled simulated preview marker moving along the real route geometry.

Do not merely jump between instruction cards while the map remains unchanged.

Inspect camera-controller readiness and React effect dependencies.

Ensure preview requests made before map initialization are applied once the map becomes ready.

Execute every Next step until the destination.

Then execute every Previous step until the origin.

Assert the actual map position, maneuver index, highlighted geometry, remaining distance and duration at each step.

Do not limit the test to 25 clicks.

Preview must never modify real GPS observations or real vehicle telemetry.

## 10. Phase 6 — Complete Real Navigation

Keep live navigation and preview strictly separate.

Live navigation must use genuine available device positions.

Verify:

- Location permission.
- Initial fix.
- Continuous location updates.
- Actual position marker.
- Heading arrow.
- Accuracy circle.
- Camera following.
- Automatic map rotation.
- Recenter.
- Route progression.
- Maneuver completion.
- Automatic rerouting.
- Pause and resume.
- Destination arrival.

Use a complete controlled moving trace for automated software testing.

Do not inject only one location observation and claim moving navigation works.

Replay an entire route through the actual application UI.

Test realistic timestamps, speeds, heading changes and positioning uncertainty.

During movement, verify:

- Vehicle position changes.
- Map camera changes.
- Completed route grows.
- Remaining route decreases.
- Remaining kilometres decrease.
- Remaining duration updates.
- Next-turn instructions progress.
- Arrival is detected correctly.

Repair the empty remaining-route fallback in MapCanvas.tsx so completed navigation does not incorrectly redisplay the original route as remaining.

When no valid fix exists, show Waiting for location and keep the planned route visible.

Never fabricate live movement.

## 11. Phase 7 — Real Remaining Distance and ETA

Calculate using actual physical route geometry and applicable road travel-time estimates.

Display:

- Total distance.
- Travelled distance.
- Remaining kilometres.
- Distance to next maneuver.
- Estimated remaining duration.
- Estimated arrival clock time.

Validate geometric projection against independent calculations.

Test irregular polyline segment lengths.

Test stationary position, route changes, missed turns, intermediate stops and arrival.

Do not calculate remaining kilometres solely from maneuver count.

Do not derive ETA from instantaneous speed alone.

Clearly disclose when live traffic data is unavailable.

Verify every displayed value against the active preview or navigation state.

## 12. Phase 8 — Install and Verify the Actual AI Assistant

Recover the existing fine-tuned model artifacts.

Install them through the actual application interface after user approval.

Verify:

- Actual model weights.
- Tokenizer.
- Model configuration.
- Runtime assets.
- Full checksums.
- Supported hardware.
- Local inference.
- Geographic data access.

Repair getVerifiedLocalAiRuntimeState() in localAiClient.ts.

A nonempty cache and stored digest must not establish that the complete model can currently execute.

Distinguish:

- Resources downloaded.
- Resources verified.
- Runtime initializing.
- Runtime ready.
- Inference failed.
- Unsupported runtime.

Execute actual inference after a cold offline restart.

Test corrupted weights, missing shards, missing tokenizer and stale verification metadata.

The essential offline assistant must remain operational without the large conversational model.

## 13. Phase 9 — Test Actual AI Conversations

Use the production Assistant panel.

Test every request independently:

- Hi.
- Hello.
- What can you do?
- Find the nearest hospital.
- Show hospitals on my map.
- Find fuel ahead.
- Show fuel stations on my route.
- Find an EV charging station.
- Find a public telephone.
- Find emergency services.
- Find food.
- Find accommodation.
- Find a repair shop.
- Find a pharmacy.
- Find a police station.
- Find a hospital and fuel.
- How many kilometres are left?
- How much time remains?
- What is my next turn?
- Show the next junction.
- What is the weather ahead?
- Can I continue offline?

For each request, capture:

- New request ID.
- Actual inference tier.
- Recognized intent.
- Validated arguments.
- Executed tool.
- Retrieved record IDs.
- Grounded response.
- Rendered map results where requested.

Do not search the entire conversation transcript for generic keywords.

Verify each new response independently.

Test multi-turn conversations that reference previous facilities.

Ensure Show it on the map actually highlights the referenced facility.

Ensure Add it as a stop proposes the correct waypoint.

Critical facts must originate from validated geographic, routing, weather and emergency tools.

Do not allow invented locations, directions, contacts or distances.

## 14. Phase 10 — Complete Offline Installation

After first application launch, obtain explicit permission to download all selected offline resources.

Provide a simple installation interface.

Required offline essentials:

- All supported Northeast map regions.
- Required connector corridors.
- Routing graph.
- Essential-service database.
- Search indexes.
- Emergency contacts.
- Junction records.
- Lightweight AI classifier.
- Required styles, fonts and icons.

Optional selected resources:

- Conversational AI.
- Offline speech.
- Licensed street photographs.

Implement and verify:

- Actual download sizes.
- Storage estimation.
- Progress.
- Pause.
- Resume.
- Retry.
- Cancel.
- Interrupted-download recovery.
- Browser restart recovery.
- Integrity verification.
- Atomic activation.
- Previous-version rollback.

Show independent readiness for every capability.

Never display Offline ready when the required place database or routing resources are missing.

## 15. Phase 11 — Weather and Automatic Online Recovery

Verify actual weather provider responses.

Display available:

- Current-location weather.
- Upcoming route weather.
- Rainfall forecasts.
- Weather near destination.
- Relevant warnings.
- Last update.

Use checkpoint arrival times to select forecast periods.

When connectivity is unavailable, label cached forecasts with their age.

When connectivity returns, actually refresh:

- Weather.
- Available road closures.
- Hazard estimates.
- Permitted geographic updates.
- Download manifests.
- Authorized incident reports.
- Authorized telemetry.

Verify network requests, response timestamps and displayed data changes.

Do not consider an Online label sufficient proof that synchronization occurred.

Preserve active navigation during refreshes.

## 16. Phase 12 — Genuine Junction Images

Preserve the previous truthful result: zero suitable licensed images across the 32 audited maneuvers.

Research additional relevant coverage from Mapillary, KartaView and Wikimedia Commons where appropriate.

Match actual maneuver coordinates, approach heading, road association and image license.

If no suitable photograph exists, use a correct topology-derived junction diagram.

Do not fabricate road photographs.

Do not claim knowledge of live traffic-light colors without a verified live signal-data source.

Keep camera Snap-to-Fix disabled unless sufficient geographically relevant data and independent accuracy validation exist.

## 17. Phase 13 — Test Every Existing Application Page

Build a complete inventory of all routes and user-facing controls.

Test:

- Explore.
- Directions.
- Offline maps.
- Route preview.
- Active navigation.
- Assistant.
- Tracking.
- Reports.
- Operations.
- Settings.
- Login.
- Account.
- Emergency assistance.
- Android companion.

Inspect every button, tab, dropdown, toggle, form, link and dialog.

Verify actual behavior and resulting application state.

Identify:

- Dead buttons.
- Unconnected handlers.
- Placeholder interactions.
- Hidden errors.
- Stale state.
- Broken imports.
- Missing resources.
- Race conditions.
- Incorrect permissions.
- Responsive layout defects.

Fix every reproducible release-blocking defect.

Maintain the existing classic premium light and dark design.

## 18. Phase 14 — Test Native Safari

The owner's screenshots show a Safari-style browser.

Native Safari verification was previously blocked.

Where authorized, enable Safari developer remote automation or guide the owner through enabling it.

Do not bypass operating-system permissions.

Run the actual application in native Safari.

Verify:

- MapLibre and WebGL rendering.
- Route geometry.
- Service markers.
- Facility popups.
- Offline downloads.
- IndexedDB.
- CacheStorage.
- Service workers.
- Preview playback.
- Location permissions.
- Supported local inference.
- Weather.
- Appearance switching.

Playwright WebKit is useful supplementary evidence but must not be labelled native Safari testing.

Test Chromium, Firefox and WebKit as well.

## 19. Phase 15 — Complete Physical and Native Device Verification

Use JDK 17 and the compatible Android SDK.

Execute:

- Lint.
- Unit tests.
- APK build.
- Emulator installation.
- Local database retrieval.
- Actual intended ONNX inference.
- Offline restart.
- Offline speech where provisioned.
- Permission handling.
- Application lifecycle.

Inspect the model actually executed.

Do not confuse an ONNX intent classifier with full conversational language-model inference.

When physical Android hardware becomes available, test actual GNSS/NavIC reception, continuous outdoor navigation, offline inference, battery and thermal behavior.

Use safe controlled testing.

Mark physical testing BLOCKED when no device is available.

## 20. Phase 16 — Hardcore Failure Injection

Deliberately test:

- Network disconnection.
- Slow connection.
- High latency.
- Packet loss.
- HTTP 429.
- HTTP 503.
- Backend restart.
- Database restart.
- WebSocket failure.
- Weather provider failure.
- Browser restart.
- Service-worker updates.
- Corrupted map tiles.
- Missing graph.
- Missing place database.
- Storage exhaustion.
- Interrupted model downloads.
- Model memory exhaustion.
- GPS permission denied.
- GPS permission revoked.
- Stale location.
- GPS jumps.
- Parallel roads.
- Hairpin bends.
- Route loops.
- Missed turns.
- Rapid user interaction.
- Simultaneous assistant requests.
- Theme changes during navigation.
- Account switching during offline reporting.

Every discovered defect must receive a reproducible failing test.

Apply the smallest correct fix.

Repeat testing after the fix.

## 21. Phase 17 — Genuine Sustained Operation

The previous 90-second browser soak is insufficient for the requested public-release qualification.

Execute actual wall-clock tests:

- 30 minutes of continuously moving route replay.
- 60 minutes of mixed application use.
- Eight-hour sustained test where infrastructure permits.

Record actual completed duration.

Monitor:

- Browser memory.
- Backend memory.
- CPU.
- Worker count.
- Timer count.
- Database connections.
- WebSocket connections.
- Request failures.
- UI responsiveness.
- Navigation consistency.

Use realistic mixed load rather than identical cached requests.

Determine actual saturation limits.

Do not describe a millisecond computational loop as a real sustained application soak.

## 22. Phase 18 — Security Clearance

Run full applicable security verification.

Include:

- Gitleaks.
- Semgrep.
- Ruff.
- Bandit.
- pip-audit.
- npm audit.
- Trivy filesystem and configuration scans.
- Actual built-container image scans.
- Authorized isolated application-security testing.

Preserve authentication, RBAC, telemetry privacy, model integrity, data integrity and distributed rate limiting.

Re-evaluate previously documented critical container vulnerabilities.

Do not claim unrestricted public-deployment clearance while unacceptable security risks remain.

## 23. Phase 19 — Complete Zero-Connectivity Proof

Use a fresh browser profile.

Install the application normally.

Approve and download the required resources through the real UI.

Disable network connectivity.

Stop backend access.

Cold restart the application.

Verify actual working:

- Offline map rendering.
- Offline selected route.
- Offline hospital markers.
- Offline fuel markers.
- Offline public telephone markers where available.
- Offline facility search.
- Offline AI assistance.
- Actual local conversational inference on compatible devices.
- Offline route preview.
- Moving simulated route playback.
- Remaining distance.
- Remaining duration.
- Offline rerouting.
- Local journey tracking with valid supplied fixes.
- Junction diagrams.
- Emergency contacts.
- Cached weather.
- Offline incident reporting.

Capture network traces proving successful offline features did not require remote responses.

Restore connectivity.

Verify actual permitted data refresh and synchronization.

## 24. Phase 20 — Complete Clean-Room Verification

Create the final distribution.

Extract it into an isolated directory.

Use fresh database volumes and fresh browser storage.

Provision all separately distributed resources through the documented installer.

Run:

- Entire backend test suite.
- Entire frontend test suite.
- Full browser acceptance suite.
- All mandatory map rendering assertions.
- Complete route preview.
- Full navigation replay.
- Actual AI inference.
- Offline cold restart.
- Security scans.

Do not test only the newly added regression files.

Do not manually copy missing resources from the original repository.

Fail the release command if any applicable mandatory requirement fails.

## 25. Final Genuine Live Preview

Do not give the owner another static screenshot gallery.

Provide the actual running integrated application.

Leave the application running locally where supported.

Provide:

- Verified local URL.
- Startup command.
- Shutdown command.
- Required resource installation command.
- Backend health verification.
- Application version.

Open the application and demonstrate every feature interactively.

The owner must be able to personally:

- Select a route.
- See the actual route line.
- Play the entire journey preview.
- Click Next and Previous.
- Observe the moving preview marker.
- Observe remaining kilometres and time.
- Enable hospital markers.
- Enable fuel markers.
- Enable telephone markers.
- Select real facilities.
- Open facility details.
- Install offline AI.
- Ask the assistant questions.
- Display assistant results on the map.
- View weather.
- Download offline maps.
- Disconnect internet.
- Restart.
- Continue using installed offline functionality.

Capture actual before-and-after screenshots and a genuine operational walkthrough.

Screenshots are supporting evidence, not substitutes for live functionality.

## 26. Required Final Deliverables

Create:

`RouteShield_NER_V6.2_Complete_Live_Application.zip`

Include or provide separately verified:

- Complete source code.
- Required geographic resources.
- Original datasets.
- Trained models.
- Model manifests.
- Offline map resources.
- Installation scripts.
- Deployment configuration.
- Android source.
- Complete automated tests.
- Genuine walkthrough.
- Actual test logs.
- Known limitations.

Create:

- docs/V62_INDEPENDENT_DEFECT_REGISTER.md
- docs/V62_RESOURCE_MANIFEST.md
- docs/V62_LIVE_FEATURE_VERIFICATION.md
- docs/V62_FULL_JOURNEY_REPORT.md
- docs/V62_ASSISTANT_INFERENCE_REPORT.md
- docs/V62_SAFARI_VERIFICATION.md
- docs/V62_ZERO_CONNECTIVITY_PROOF.md
- docs/V62_SECURITY_REPORT.md
- docs/V62_FINAL_RELEASE_DECISION.md

Generate SHA-256 checksums.

Verify the actual final distribution.

## 27. Final Non-Negotiable Stop Condition

Do not mark the release complete because compilation succeeds.

Do not mark a feature complete because a control exists.

Do not mark navigation complete after injecting one coordinate.

Do not mark the entire journey preview complete after testing one maneuver.

Do not mark assistant accuracy complete based on classifier accuracy.

Do not mark conversational AI ready merely because a cache or model manifest exists.

Do not ignore failed automated assertions.

Do not fabricate data, GPS measurements, model results or test evidence.

For every failure:

REPRODUCE → ROOT CAUSE → FAILING TEST → SMALLEST CORRECT FIX → REAL UI VERIFICATION → FULL REGRESSION.

The final objective is a completely functional, integrated, locally running application with independently verified user-facing features.

External hardware, unavailable licensed imagery and formal disaster-safety certification remain separate qualification gates.

Do not publicly deploy without authorization.

Execute all actionable engineering work.

BEGIN V6.2 COMPLETE LIVE APPLICATION REPAIR IMMEDIATELY.