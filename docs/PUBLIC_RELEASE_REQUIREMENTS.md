# RouteShield NER — Public Release Requirements & Release Classification Matrix

**Target Qualification Scope:** Public Research / Demo Release (with Controlled-Pilot Security Controls).  
**Explicitly Excluded (`BLOCKED`):** Unattended emergency dispatch / life-safety certification, physical Android hardware GNSS reception testing, and prospective highway field validation.

| Req ID | Requirement | Mapped Defects / Stages | Primary Acceptance Criteria |
|---|---|---|---|
| **PR-01** | Public HTTPS & Transport Hardening | Stage 2, `Caddyfile.prod`, `compose.prod.yaml` | TLS/HSTS, strict CSP/XSS/Referrer/Permissions headers, no unauthenticated DB/backend port exposure |
| **PR-02** | Zero-Trust Auth, Persistent Sessions & RBAC | `PUBLIC-001`..`004`, `PUBLIC-013`, Stage 3 | PG-backed `users`/`user_sessions`/`registered_devices`, unique per-user scrypt salts, prod fail-closed secrets, RBAC + ownership checks on `/telemetry*` & `/incidents*` |
| **PR-03** | Privacy-by-Design & DPDP Compliance | Stage 4, `PUBLIC-001`, `PUBLIC-014`, `PUBLIC-016` | Strip PII from public endpoints, short retention policies, Privacy Policy + Terms + Notices visible in UI, `Cache-Control: no-store` on sensitive JSON |
| **PR-04** | Offline Integrity & Generation Isolation | `PUBLIC-005`, Stage 5 | Manifest SHA-256 verification, atomic pack stage/promote/GC, versioned tile cache `ner-tiles-gen-{gen}-{region}` |
| **PR-05** | Routing Correctness & Concurrent Scaling | `PUBLIC-006`, `PUBLIC-007`, Stage 6–7 | Way-via & node-via turn rules preserved across server & worker; 5,000-case parity; singleflight + bounded LRU route cache with >=99% success at concurrent load |
| **PR-06** | Model Artifact Trust & Reproducibility | `PUBLIC-009`, `PUBLIC-015`, Stage 8 | Committed SHA-256 `hazard_manifest.json` enforced before model load + tamper test + safe format evaluation + reproducible midpoint extraction |
| **PR-07** | Buildable Android GNSS Companion | `PUBLIC-010`, Stage 9 | Complete Gradle project compiles APK cleanly (`assembleDebug` + unit tests); physical device GPS remains honestly `BLOCKED` |
| **PR-08** | Migration, Backup & Restore Resilience | `PUBLIC-011`, `PUBLIC-012`, Stage 10 | Advisory-locked `scripts/migrate.py` works fresh + incremental; `backup_and_restore.sh` passes roundtrip & fails on corrupt dump |
| **PR-09** | Frontend Auth/Expiry UX & Disclosure | `PUBLIC-014`, Stage 11 | Login/logout, expiry recovery without silent data loss, SIMULATED telemetry & model disclaimer badges, a11y + multi-viewport checks |
| **PR-10** | Load, Chaos, Security, Observability & CI | `PUBLIC-008`, `PUBLIC-012`, Stage 12–15 | Endpoint-wide bounded rate limits, structured logs + `/healthz`/`/metrics`, multi-endpoint load suite, security probes, SBOM, Postgres/PostGIS CI |
| **PR-11** | Licensing, Notices & Clean-Room Archive | `PUBLIC-016`, Stage 16–18 | Apache-2.0 `LICENSE`, resolved geoBoundaries `CC BY 4.0`, Open-Meteo notice, `CHANGELOG.md`, `SECURITY.md`, verified clean-room ZIP extraction |
