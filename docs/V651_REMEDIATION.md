# V6.5.1 scoped repair and recheck

Baseline: V6.5 archive SHA-256 `80f64f3aaded4911ca31c5da07301d3b8e1f033716bb937ca013866b9ef498d2`. ZIP CRC verified. The supplied CSV has 50 historical tracking rows (36 BUG IDs, 9 V641 recheck labels, 5 V65 labels). It contains statuses, not 50 reproduced open defects. Preserve all rows. BUG-0019 remains blocked. No historical item is promoted to fully verified.

## Results

The 77 prior scoped checks passed. Two new controlled suites: original 1/12 and 2/17; updated 12/12 and 17/17. Total 106 named targeted checks. The 26 failed baseline assertions overlap and do not represent 26 independent bugs. No full frontend/backend/browser suite was completed. The new tests run actual transpiled production functions/classes with controlled browser/storage/model dependencies. Model installer tests use fixture bytes and mock inference; they do not prove actual ONNX execution.

## Repair groups

- V651-01: Optional model quota underestimation. `frontend/src/provisioningCoordinator.ts`. Evidence: model quota uses actual.
- V651-02: Reused consent after package changes/reset. `frontend/src/provisioningCoordinator.ts`. Evidence: changed package; reset clears.
- V651-03: Pause/reset lost during asynchronous setup. `frontend/src/provisioningCoordinator.ts`. Evidence: pause during storage; pause after model; reset during quota.
- V651-04: False selected-region readiness and unchecked service worker. `frontend/src/provisioningCoordinator.ts; frontend/src/offlineStorage.ts`. Evidence: selected missing region; uncontrolled service worker; regional readiness.
- V651-05: Unavailable browser speech advertised as installed. `frontend/src/offlineStorage.ts; frontend/src/components/OfflineSetupModal.tsx`. Evidence: unimplemented optional voice; local TTS.
- V651-06: Retry loses optional model requirements. `frontend/src/provisioningCoordinator.ts`. Evidence: retry does not silently ignore.
- V651-07: Cancellation clears checkpoint before worker ends. `frontend/src/offlineDownloadManager.ts`. Evidence: cancel waits.
- V651-08: Metadata alone qualifies missing tiles. `frontend/src/offlineStorage.ts`. Evidence: pack metadata; missing CacheStorage.
- V651-09: Unsigned or downgraded place checksum accepted. `frontend/src/offlineStorage.ts`. Evidence: unsigned places; legacy-only digest; missing digest.
- V651-10: Mismatched region and count accepted for places. `frontend/src/offlineStorage.ts`. Evidence: wrong region; wrong places count.
- V651-11: Incomplete/cancelled model download publishes manifest. `frontend/src/localAiClient.ts`. Evidence: model cancellation; failed shard; successful fixture.
- V651-12: Absent digest accepted and cache deleted on bad shard. `frontend/src/localAiClient.ts`. Evidence: unavailable hash; checksum mismatch.

## Other source hardening (not separately runtime-proven)

Tile manifest region/path/size checks, graph-region checks, abort checks before promotion, settling concurrent tile workers before cache cleanup, removing retry timer listeners, and honest offline connectivity status. These changes are parsed but full browser/IndexedDB behavior is unverified. A historical graph-only fixture's mapsInstalled assertion was corrected to false because it does not install any map tiles. The unsupported browser offline STT pack is explicitly marked unavailable rather than advertised as installed. Optional model cancellation suppresses late readiness; a runtime initialization already in progress may finish internally, and model cache replacement is not an atomic versioned transaction. Retry may re-download maps; further browser verification is needed.

## Blockers

- Offline npm installation failed ENOTCACHED (zustand). Public registry DNS resolution unavailable. Full TypeScript dependency-aware build blocked by missing type definitions.
- Backend pytest collection still reports 16 errors; required packages (including asyncpg) are not installed. PostgreSQL and Docker unavailable.
- Complete original model resources and geographic metadata: 20 required files missing. Regional graph and tiles unverified.
- Actual integrated browser acceptance, real model inference, full security, physical GNSS and three complete clean audit cycles remain unexecuted/incomplete. No zero-defect or release certification claim.

## Reproduce

`bash scripts/verify_v651_local.sh` runs scoped tests. `python3 scripts/v65_runtime_preflight.py` diagnoses prerequisites. Restore original resources from the developer's project and configure the test database before `node scripts/verify_v651_acceptance.mjs`.

See `artifacts/v651/` for original uploaded register, raw logs, exit codes, patch, revised register and release gates.
