# V6.3 development candidate setup

1. Extract into a new folder; preserve all original releases.
2. Run `python3 scripts/check_v62_resources.py --bundled-only` and the full `python3 scripts/check_v62_resources.py`. The full preflight must pass before advertising complete local AI or geographic readiness.
3. Restore actual original `data/v5` model files from the V5.1 offline AI package using `data/v5/assistant_v51_onnx_manifest.json`. Restore the original graph/PostGIS generation and lawful map tile resources. Restore the two junction/imagery manifests or rebuild from actual PBF inputs (the imagery coverage builder must not invent direction matches).
4. Follow the original README/Compose installation with compatible Node >=20.19, Python and JDK 17; use a fresh isolated PostGIS database and real required environment settings. See `docs/V62_SETUP.md` for resource mounting/ingestion context, but use the new V6.3 tests below. No localhost URL was verified here.
5. `cd frontend && npm ci && npm run build && npm test`; install the backend locked dependencies and run full pytest with a real isolated database. Install Playwright browsers using the compatible frontend dependencies.
6. From root: `bash scripts/verify_v63_local.sh`. With backend virtualenv, built frontend and a verified `NER_TEST_DATABASE_URL`, run `node scripts/verify_v63_acceptance.mjs` for the new controlled browser acceptance harness. Its results must be examined; it was not runnable here. Do not use historical V6.1/V6.2 reports as V6.3 evidence.
7. Perform complete manual source reviews, security scans, real sustained browser/device testing and fresh release qualification. Read `V63_REMEDIATION_AND_PROOF.md` for all current gaps.
