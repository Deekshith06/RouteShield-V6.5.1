# RouteShield NER — Container Security Remediation & Final Image Trivy Audit

All three production deployment container images were rebuilt and scanned directly with Trivy `0.76.2` (`--severity CRITICAL,HIGH`, plus secret detection) against the live staging images (`routeshield-tls-staging-{api,web,db}`). No blanket ignore files (`.trivyignore`) or `--ignore-unfixed` suppressions were used.

## 1. Before vs After Vulnerability Reduction

| Deployment Image | Previous Base & Trivy Result | Upgraded Base & Remediation | Current Trivy Result (Final Built Image) |
|---|---|---|---|
| **API (`backend/Dockerfile`)** | `python:3.12-slim-bookworm` -> **`102`** (`2`C, `100`H) | `python:3.12-slim-trixie` (`debian 13.8`) + `apt-get upgrade -y` + `USER ner` (`uid=10001`) | **`53` HIGH rows (`13` unique CVEs), `0` CRITICAL, `0` fixable, `0` Python CVEs, `0` secrets** |
| **Web Gateway (`frontend/Dockerfile`)** | `caddy:2.10.2-alpine` -> **`107`** (`6`C, `101`H) | `caddy:2.11-alpine` (`alpine 3.24.4`) + `apk upgrade --no-cache` + non-root `USER caddy` (`uid=10001`, `cap_net_bind_service=+ep`) | **`2` HIGH (`2` unique Go CVEs), `0` CRITICAL, `0` Alpine OS CVEs, `0` secrets** |
| **Database (`backend/postgres.Dockerfile`)** | `postgres:16-bookworm` -> **`183`** (`157` OS [`5`C, `152`H] + `26` `gosu`) | `postgres:16-trixie` (`debian 13.8`) + `apt-get upgrade -y` + **multi-stage `gosu@29b939aa5bd4` built with `golang:alpine` (`Go 1.27+`)** + runtime deletion of `ssl-cert-snakeoil.{key,pem}` | **`95` OS rows (`35` unique CVEs: `1` CRITICAL `CVE-2026-6653`, `34` HIGH, `0` fixable) + `0` `gosu` CVEs (`26 -> 0`!)** |

## 2. Highlights & Detailed Risk Register

1. **`gosu` Remediation Verified (`26 -> 0` CVEs):** Compiling `github.com/tianon/gosu@29b939aa5bd4` from source inside `backend/postgres.Dockerfile` with current `golang:alpine` eliminated all `26` legacy Go `1.24.6` stdlib advisories, including `CRITICAL` `CVE-2025-68121`.
2. **`/etc/ssl/private/ssl-cert-snakeoil.key` Removal Verified:** Executing `rm -f /etc/ssl/private/ssl-cert-snakeoil.key /etc/ssl/certs/ssl-cert-snakeoil.pem` removes both files from the live container filesystem (`docker run --rm --entrypoint "" routeshield-tls-staging-db ls -la /etc/ssl/private/` confirms an empty directory; Trivy still reports `1` immutable base-layer `Secret` match prior to the OCI whiteout).
3. **Complete Per-CVE Inventory & Owner Acceptance Gate:** Every unique CVE (`13` API + `2` Web + `35` DB), installed package version, reachability analysis (`0` `ST_GeomFromGML`/`ST_GeomFromKML`/`xmlparse` calls in `backend/ner/`), compensating control, and the explicit **owner acceptance requirement** for unpatched `CVE-2026-6653` (`libxml2` `CRITICAL`) is documented in [`docs/RESIDUAL_SECURITY_RISK_REGISTER.md`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/docs/RESIDUAL_SECURITY_RISK_REGISTER.md).
