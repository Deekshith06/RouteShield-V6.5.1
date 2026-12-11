# V6 Security, Privacy & Data/API Licensing Audit

## 1. Automated Static Security, Secrets & Dependency Scans
- **Frontend Dependencies (`npm audit --omit=dev --audit-level=high`):** `found 0 vulnerabilities`.
- **Vulnerability Lockfile Scan (`trivy fs --scanners vuln --severity HIGH,CRITICAL` on `frontend/package-lock.json`):** `0` High/Critical vulnerabilities detected.
- **Working Tree Secret Scan (`gitleaks detect --no-git` on `frontend/src` and `backend/ner`):** `0` secrets or leaked credentials detected across source modules (`no leaks found`).
- **Baseline Git History Scan Note:** Scanning historical git commits via `gitleaks` flags 14 legacy development/test fixture patterns in prior commits (`ner-driver-local`, test DB credentials restricted to local Docker `127.0.0.1:55432`); production deployments enforce non-default `NER_SESSION_SECRET` and explicit environment passwords.
- **Python Environment Consistency:** Validated against `NER_FRESH` and `NER_TEST` Postgres test suites (`66 passed` in `pytest`).

## 2. Backend Path Guard & API Security
- `GET /api/v1/offline-imagery/file/{filename:path}` enforces canonical root containment (`Path.resolve()` relative-to verified `imagery_dir` check) and blocks path traversal sequences (`../etc/passwd`, encoded slashes -> HTTP 403/404 in `test_v6_weather_junctions_imagery.py`).
- Weather calls are routed exclusively via backend `POST /api/v1/weather/corridor` with input clamping (`max 8 checkpoints`, `max 72h offset`), zero client-side key exposure, and strict error sanitization.

## 3. External API & Spatial Dataset Licensing Compliance
- **OpenStreetMap:** © OpenStreetMap contributors (ODbL) — attributed in map styles, routing docs, and junction control attribution (`882` real OSM controls extracted from Geofabrik PBFs).
- **Open-Meteo Forecast API:** CC BY 4.0 attribution (`Open-Meteo Forecast API (CC BY 4.0)`) displayed in UI weather panel and assistant provenance; suitable for non-commercial/public research demonstration release.
- **KartaView / Wikimedia Commons:** Strict license + direction audit (`docs/V6_IMAGERY_COVERAGE_AUDIT.md`) confirmed `0/32` direction-matched licensed junction photos, avoiding any ToS violation (such as Mapillary bulk redistribution) and falling back cleanly to original local SVG topology diagrams.
- **Privacy:** Local voice, map matching, navigation steps, weather caches, and `11,267` essential service lookups stay on-device offline; no analytics SDKs or covert background tracking exist.
