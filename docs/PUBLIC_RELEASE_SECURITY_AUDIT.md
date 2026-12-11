# RouteShield NER — Public Release Security Assessment

**Assessment Standard Baseline:** OWASP ASVS (Authentication, Session Management, Access Control, Cryptography, Rate Limiting), Indian DPDP Act 2023 Transparency, scikit-learn Safe Model Persistence.

| Domain | Control Verified | Evidence / Test Proof |
|---|---|---|
| Credential Storage (`PUBLIC-004`) | Unique CSPRNG 16-byte random salt per password; scrypt `N=131072` (`maxmem=256MiB`) in production | `test_public_004_non_deterministic_salt_and_prod_secrets` |
| Session Persistence & Rotation (`PUBLIC-003`) | PostgreSQL `user_sessions` + `users.token_version`, `NER_SESSION_SECRETS` multi-key rotation, `/auth/logout` DB revocation, admin suspension | `test_public_001_003_007_013_live_db_auth_persistence_devices_and_route_scaling` |
| Telemetry & Device Security (`PUBLIC-001`, `013`) | Unauthenticated `/telemetry/live` returns `401`; non-owner reads/writes blocked `403`; monotonic `seq_no` replay blocked `409`; `Cache-Control: no-store` | `test_public_001_003_007_013_live_db_auth_persistence_devices_and_route_scaling` |
| Incident Reporting & Privacy (`PUBLIC-002`, `Stage 4`) | Unauthenticated `POST /incidents` blocked `401`; `Viewer`/`Analyst` blocked `403`; public `GET /incidents` strips PII; `reporter_username` derived server-side | `test_final_audit_regressions.py`, `test_final_db_and_security_audit.py` |
| Rate Limiting & Anti-Spoofing (`PUBLIC-008`) | LRU bounded `SlidingWindowLimiter(max_keys=10_000)`, `client_ip()` trusts forwarding headers strictly from `NER_TRUSTED_PROXIES`, PostgreSQL distributed auth lockout check, WS cap `10/IP` & `250` global | `test_public_008_bounded_limiter_eviction_and_trusted_proxy_ip`, `main.py` |
| ML Supply Chain (`PUBLIC-009`) | Manifest SHA-256 verified before load (`data/hazard_manifest.json`); pickle-free `hazard_bundle.skops` with explicit `TRUSTED_SKOPS_TYPES` allowlist | `test_public_009_model_tamper_fails_closed_before_load`, `test_phase2_ml.py` |
| Static & CVE Scans | `uvx ruff check backend` (0 errors), `uvx bandit -r backend/ner` (0 issues), `uvx pip-audit` (0 CVEs), `npm audit --omit=dev` (0 CVEs) | [`artifacts/public-release/verification/`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/public-release/verification/) |
| Reverse Proxy & TLS (`Stage 2`) | `deploy/caddy/Caddyfile.prod` + `compose.prod.yaml` with `Strict-Transport-Security`, CSP, `X-Frame-Options: DENY`, internal DB/API port isolation | [`deploy/caddy/Caddyfile.prod`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/deploy/caddy/Caddyfile.prod), [`compose.prod.yaml`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/compose.prod.yaml) |
