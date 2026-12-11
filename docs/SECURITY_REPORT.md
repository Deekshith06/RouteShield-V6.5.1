# Security Assessment Report (Phases 0.5 & 12 Certified)

## 1. Vulnerability, SAST & Dependency Hygiene

- **`pip-audit -r backend/requirements.txt`:** Upgraded `Pillow 12.3.0 -> 13.0.0`, reducing vulnerabilities from `42` to **`0`** (`No known vulnerabilities found`).
- **`npm audit`:** **`0` advisories** across frontend dependencies.
- **Static Analysis (`uvx ruff check backend` & `uvx bandit -r backend/ner -q`):** **`0` lint errors, `0` Bandit security findings** (removed B101 `assert`s, removed `import pickle`, avoided SQL f-strings, narrowed exception handlers).
- **CycloneDX-Lite SBOM:** Generated cleanly in [`SBOM.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/SBOM.json) covering all runtime PyPI packages and `package-lock.json` npm packages.

## 2. Database Least-Privilege & Schema Protections

- PostgreSQL 16 role boundaries enforced cleanly in [`roles.sql`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/database/roles.sql) and [`003_phase9_12.sql`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/migrations/003_phase9_12.sql):
  - `ner_web` uses column-level `SELECT` / `INSERT` / `UPDATE` grants on `incidents`, preserving strict denial on `incidents.photo` (`SELECT photo` forbidden) and lacking `DELETE` / `TRUNCATE`.
  - `ner_weather` can update only precipitation/flood/risk scoring columns (`UPDATE road_segments SET is_blocked=true` denied).
  - `audit_logs` permits `SELECT, INSERT` only for `ner_web` (append-only trail; no `UPDATE`/`DELETE`).

## 3. Application RBAC, Authentication, Rate Limiting & Headers (Phase 12)

- **7-Role RBAC (`backend/ner/security.py`):** `Administrator`, `Dispatcher`, `Field Engineer`, `Reviewer`, `Analyst`, `Driver`, `Viewer` authenticated via `scrypt` (`N=16384, r=8, p=1`) credential verification and HMAC-SHA256 signed expiring Bearer tokens (`hmac.compare_digest`), preserving legacy `X-Reviewer-Token` compatibility for automated verification.
- **Verified Enforcement (`backend/tests/test_phase9_12_api_security.py`):**
  - Unauthenticated access to `/api/v1/audit-logs` returns `401`.
  - `Viewer` accessing `/api/v1/audit-logs` returns `403`.
  - `Reviewer` accessing `/api/v1/admin/retention-purge` returns `403`.
  - Failed/successful logins, incident review/reconciliation, live telemetry ingestion, and PII anonymization write immutable records to `audit_logs`.
- **Rate Limiting & Transport Hardening:**
  - Sliding-window rate limiters return HTTP `429` + `Retry-After` + `X-RateLimit-Remaining` on `/api/v1/auth/login` (`25/min`), `/api/v1/incidents` (`60/min`), and `/api/v1/route` (`120/min`, observed firing `429` at request #121 under load test).
  - Strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy` enforced in both FastAPI middleware and [`Caddyfile`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/frontend/Caddyfile).
