# Security Policy — RouteShield NER

## Supported Release Branches

| Version / Branch | Support Status | Notes |
|---|---|---|
| `dev/public-release` (`2.0.0-public`) | **Active** | Zero-trust hardened public research/demo release |
| `dev/routeshield-ner` (`5f2f40b`) | Security-superseded | Upgrade to `dev/public-release` for persistent sessions, device ownership, and manifest-verified ML loading |

## Reporting a Vulnerability

Please do **not** open public GitHub issues with unpatched security exploits, live credentials, or denial-of-service proof-of-concepts against hosted deployments.

- Email / Security Contact: `security@routeshield-ner.example` (replace with operator security contact before hosted deployment)
- Include: affected endpoint/component, reproduction steps, impact assessment, and any suggested fix.
- Target acknowledgment SLA: 72 hours.

## Production Security Requirements

1. Run behind HTTPS/TLS (`deploy/caddy/Caddyfile.prod` + `compose.prod.yaml`) with `NER_ENV=production` and `NER_ALLOW_DEV_DEFAULTS=0`.
2. Supply `NER_SESSION_SECRET` (>= 32 high-entropy characters) and unique distinct database passwords (`POSTGRES_PASSWORD`, `NER_WEB_DB_PASSWORD`, `NER_INGEST_DB_PASSWORD`, `NER_WEATHER_DB_PASSWORD`).
3. Verify `data/hazard_manifest.json` integrity before starting workers that load ML artifacts (`skops` allowlist + SHA-256 verification).
4. Configure `NER_TRUSTED_PROXIES` strictly to upstream reverse-proxy / load-balancer CIDRs so clients cannot spoof `X-Forwarded-For`.
