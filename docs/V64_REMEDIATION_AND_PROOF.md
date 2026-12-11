# V6.4 scoped remediation and verification evidence

**Status: NO-GO for public release.** Archive-derived development candidate, not a complete release. All 760 original archived paths retained; 20 baseline source/test/config files changed before the documentation updates. No original data or model weights removed. Original Git branch cannot be created in this archive-only environment; no claimed Git commit.

## New evidence

The same new controlled test scripts executed on exact baseline source files and updated source. Baseline: frontend 5 pass/14 fail, backend 2 pass/5 fail, extracted route callbacks 0 pass/5 fail. Candidate: 19 frontend, 7 backend, 5 route callback checks pass (31 total). Some failures are absent new helper functions or missing lifecycle interface, rather than separate production defect reproductions. Route callback tests execute actual AST-extracted callback bodies with controlled worker and state setters; not a mounted React app or graph routing test. Weather provider fixtures are controlled responses, not observations. Prior 18 isolated V6.3 checks pass using complete schema fixtures (fixture updates are in the patch). Existing preview tests cover 1,001 synthetic positions; prior WebSocket loopback, SQLite integrity and AI readiness checks remain scoped. See final-local.log and before/after logs. No actual conversational model inference executed.

## Scope and remaining limitations

BUG-0021–0034 receive targeted source corrections, with controlled evidence as recorded in defects-after.csv. BUG-0035/0036 have stronger acceptance scripts but remain PARTIAL: actual browser execution blocked; authorized queue/telemetry recovery and off-route reroute scenarios remain unimplemented as full acceptance cases and explicitly cannot pass the new gate. The 25 km provider grid tolerance is a conservative chosen validation threshold, not independently verified coverage. Metadata caches are schema-validated; cryptographic authentication on cache reads and user-facing loading state are not fully verified. Live route controls disallow unconfirmed hub/variant/config changes during active navigation, and facility routing requires a loaded graph; full UX and restriction handling beyond current weight/height settings remain unverified.

The original 20 missing model/junction artifacts are still absent; original graph and tile provisioning unverified. npm offline cache missing dependencies, DNS probes failed, production build stopped at missing type definitions, backend pytest collection has 16 errors (dependencies), Playwright unavailable. No full browser/native, sustained runtime, security or physical device qualification. No comprehensive three-pass manual review: zero files certified, zero clean audit cycles. No five final release gates passed. Existing test scripts and new gates are not proof of actual public operation. No fake resources or test results were added.

## Reproduction

From extracted candidate root: `bash scripts/verify_v64_local.sh` (requires global or compatible TypeScript, Node, Python and httpx). `python scripts/check_v62_resources.py` checks resource blockers. After restoring the original resources, install frontend and backend lockfile dependencies, provision the original PostGIS graph and tiles, run full builds/tests, then `node scripts/verify_v64_acceptance.mjs`. The V6.4 browser gate cannot pass while required unimplemented evidence is absent. See previous setup documentation and original audit archives.

## Release decision

Software development candidate only; full integrated application, public demonstration qualification, physical field pilot and field-certified emergency system are not qualified. Resume audit with the inventory and defect register, not with an assumption that any full gate passed.
