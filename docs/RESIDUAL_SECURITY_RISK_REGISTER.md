# RouteShield NER — Residual Security Risk Register

**Audit Date:** 2026-11-27  
**Branch:** `dev/public-release`  
**Scanner Versions:** Trivy `0.76.2`, Gitleaks `8.30.1`, Semgrep `1.187.0`, Bandit, Ruff, `pip-audit`, `npm audit --omit=dev`  
**No blanket ignore files (`.trivyignore`) or `--ignore-unfixed` suppressions are used.** Every residual advisory in the final rebuilt production deployment images is enumerated verbatim below.

---

## 1. Executive Summary & Release Policy Gate

| Service / Image | Base Image | Before Remediation | After Remediation | Fixable CVEs Remaining | Secrets (Runtime FS / Image) | Release Status |
|---|---|---|---|---|---|---|
| **API** (`routeshield-tls-staging-api`) | `python:3.12-slim-trixie` (`debian 13.8`) | `102` (`2C`, `100H`) | **`53` HIGH rows (`13` unique CVEs), `0` CRITICAL** | **`0`** (`0` Python CVEs) | `0` / `0` | Acceptable for bounded public demo with documented OS mitigations |
| **Web Gateway** (`routeshield-tls-staging-web`) | `caddy:2.11-alpine` (`alpine 3.24.4`) | `107` (`6C`, `101H`) | **`2` HIGH rows (`2` unique Go stdlib/x/net CVEs), `0` CRITICAL** | `1` (`golang.org/x/net` inside upstream Caddy binary) | `0` / `0` | Acceptable with WAF/header/non-root controls; upgrade Caddy when upstream ships `x/net >= 0.62.0` |
| **Database** (`routeshield-tls-staging-db`) | `postgres:16-trixie` (`debian 13.8`) + source-built `gosu` (`Go 1.27.4`) | `183` (`157` OS [`5C`, `152H`] + `26` `gosu`) | **`95` OS rows (`35` unique CVEs: `1` CRITICAL `CVE-2026-6653`, `34` HIGH) + `0` `gosu` CVEs** | **`0`** OS packages | `0` runtime FS (`1` Trivy base-layer notice) | **OWNER APPROVAL REQUIRED** for unpatched `CVE-2026-6653` before unrestricted public exposure |

> [!CAUTION]
> **Critical Finding Gate (`CVE-2026-6653`):** `routeshield-tls-staging-db` contains one unpatched upstream Debian 13 (`trixie`) `CRITICAL` advisory in `libxml2` (`2.12.7+dfsg+really2.9.14-2.1+deb13u3`, `FixedVersion: None`), required dynamically by `postgresql-16-postgis-3` / `libgdal39`. Although reachability from public HTTP/API routes is **mitigated** (`ports: []` private Docker bridge + `ner_web` non-superuser role + `grep` confirms `0` calls to `ST_GeomFromGML`, `ST_GeomFromKML`, or `xmlparse` across `backend/ner`), an unpatched `CRITICAL` CVE cannot be auto-waived under zero-trust policy and **blocks unrestricted public production deployment without explicit system-owner sign-off**.

---

## 2. Hardening Applied in Final Clearance

1. **Eliminated `26` `gosu` CVEs (`1` CRITICAL `CVE-2025-68121`, `25` HIGH) in `postgres:16-trixie`:**
   - [`backend/postgres.Dockerfile`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/backend/postgres.Dockerfile) compiles `github.com/tianon/gosu@29b939aa5bd4` (`v1.20`) with current `golang:alpine` (`Go 1.27+`) in a multi-stage build and replaces Debian's legacy Go `1.24.6` binary at `/usr/local/bin/gosu`.
   - Verified in [`trivy_img_prod_db.json`](file:///Users/deekshith/Downloads/Chrome/ner-logistics%202/artifacts/security-scans/trivy_img_prod_db.json): `/usr/local/bin/gosu` findings dropped **`26 -> 0`**.
2. **Removed Default Debian Snakeoil Key From Live DB Container Runtime FS:**
   - `backend/postgres.Dockerfile` executes `rm -f /etc/ssl/private/ssl-cert-snakeoil.key /etc/ssl/certs/ssl-cert-snakeoil.pem`.
   - Verified via `docker run --rm --entrypoint "" routeshield-tls-staging-db ls -la /etc/ssl/private/ /etc/ssl/certs/ssl-cert-snakeoil.pem`: both files are absent in the live container filesystem (empty `/etc/ssl/private/`). Note that Trivy still emits `1` lower-layer `Secret` alert because immutable OCI base layers from `postgres:16-trixie` (`ssl-cert` dependency of `postgresql-common`) retain the deleted lower-layer file prior to the OCI whiteout.

---

## 3. Complete Unique CVE Inventory (`routeshield-tls-staging-api`)

**Summary:** `53` total rows = `13` unique CVEs (`0` CRITICAL, `13` HIGH, `0` `FixedVersion` available, `0` Python dependency CVEs). Runtime executes strictly as unprivileged `USER ner` (`uid=10001`).

| CVE ID | Severity | Packages & Installed Version | Upstream Fix | Exposure & Exploitability in RouteShield Runtime | Compensating Control |
|---|---|---|---|---|---|
| `CVE-2025-69720` | HIGH | `libncursesw6`, `libtinfo6`, `ncurses-base`, `ncurses-bin` (`6.5+20250216-2`) | `NO_FIX` | **Not Exposed:** Terminal UI library unused by FastAPI headless workers. | Non-root runtime, no interactive shell exposed to network. |
| `CVE-2026-107494` | HIGH | `libssl3t64`, `openssl`, `openssl-provider-legacy` (`3.5.9-1~deb13u1`) | `NO_FIX` | **Low/None:** Unbounded OpenSSL QUIC frame queueing; API serves HTTP/1.1 behind Caddy TLS proxy. | Caddy terminates external TLS (`HTTP/1.1` backend proxy over internal bridge). |
| `CVE-2026-124709` | HIGH | `libssl3t64`, `openssl`, `openssl-provider-legacy` (`3.5.9-1~deb13u1`) | `NO_FIX` | **Low/None:** OpenSSL QUIC stream memory leak; API uses TCP sockets inside private bridge. | Private network isolation (`ports: []` in `compose.prod.yaml`). |
| `CVE-2026-119373` | HIGH | `libsqlite3-0` (`3.46.1-7+deb13u2`) | `NO_FIX` | **Not Exposed:** SQLite FTS5 buffer overflow; app uses PostgreSQL/PostGIS (`asyncpg`) only. | No SQLite database queries or untrusted SQLite uploads accepted. |
| `CVE-2026-119374` | HIGH | `libsqlite3-0` (`3.46.1-7+deb13u2`) | `NO_FIX` | **Not Exposed:** Corrupted SQLite FTS5 index; Python runtime linked against `libsqlite3`, unused. | Same as above. |
| `CVE-2026-119379` | HIGH | `libsqlite3-0` (`3.46.1-7+deb13u2`) | `NO_FIX` | **Not Exposed:** SQLite session changesets; unused by application. | Same as above. |
| `CVE-2026-16742` | HIGH | `libsystemd0`, `libudev1` (`257.13-1~deb13u1`) | `NO_FIX` | **Not Exposed:** `systemd-homed` local privilege escalation; `systemd-homed` not installed/running in container. | Single-process non-root container (`uid=10001`). |
| `CVE-2026-54369` | HIGH | `libacl1` (`2.3.2-2+b1`) | `NO_FIX` | **Not Exposed:** Local symlink traversal in ACL helpers; API writes no host paths and does not invoke `setfacl`/`getfacl`. | Non-root user (`uid=10001`), strict file upload limits & media MIME validation. |
| `CVE-2026-76642` | HIGH | `bsdutils`, `libblkid1`, `liblastlog2-2`, `libmount1`, `libsmartcols1`, `libuuid1`, `login`, `mount`, `util-linux` (`1:2.41.5-0+deb13u1` / `1:4.16.0-2+really2.41.5-0+deb13u1`) | `NO_FIX` | **Not Exposed:** Failed mount helper post-hooks require Linux mount capabilities. | Container drops host mount access and runs unprivileged `uid=10001`. |
| `CVE-2026-78408` | HIGH | Same `util-linux` suite (`2.41.5-0+deb13u1`) | `NO_FIX` | **Not Exposed:** `nsenter --join-cgroup` local escape; no untrusted shell execution. | Unprivileged `uid=10001`; no subprocess invocation on user input. |
| `CVE-2026-78409` | HIGH | Same `util-linux` suite (`2.41.5-0+deb13u1`) | `NO_FIX` | **Not Exposed:** `X-mount.subdir` mount escape; unused. | Container lacks `SYS_ADMIN`/mount capability. |
| `CVE-2026-78410` | HIGH | Same `util-linux` suite (`2.41.5-0+deb13u1`) | `NO_FIX` | **Not Exposed:** Restricted bind mount source redirect; unused. | Container lacks `SYS_ADMIN`/mount capability. |
| `CVE-2026-9538` | HIGH | `perl-base` (`5.40.1-6+deb13u1`) | `NO_FIX` | **Not Exposed:** `Archive::Tar` DoS; Python API does not invoke `perl` or `Archive::Tar`. | Python-only FastAPI execution path. |

---

## 4. Complete Unique CVE Inventory (`routeshield-tls-staging-web`)

**Summary:** `2` total rows = `2` unique CVEs (`0` CRITICAL, `2` HIGH, `0` Alpine OS CVEs, `0` secrets). Container runs as non-root `USER caddy` (`uid=10001`) with `cap_net_bind_service=+ep`.

| CVE ID | Severity | Go Module & Version | Upstream Fix | Exposure & Exploitability in RouteShield Runtime | Compensating Control |
|---|---|---|---|---|---|
| `CVE-2026-116587` | HIGH | `github.com/go-jose/go-jose/v3=v3.0.5` | `NO_FIX` | **Not Exposed:** Crafted RSA parameters in JWK verification (`go-jose`). Caddy does not terminate external OIDC/JWK auth in `Caddyfile.prod`. | Internal FastAPI uses custom scrypt + HMAC session tokens; `jwt`/JWK Caddy handlers absent. |
| `CVE-2026-78661` | HIGH | `golang.org/x/net=v0.60.0` | `0.62.0` (requires upstream Caddy rebuild) | **Low/Not Exposed:** DoS in `golang.org/x/net/html` HTML tokenizer. Caddy operates strictly as static `file_server` + HTTP reverse proxy without parsing HTML bodies. | Rate limiting in API (`rate_limit_buckets`), strict `request_body max_size` on `/api/v1/incidents`; upgrade Caddy base tag once upstream releases binary built with `x/net >= 0.62.0`. |

---

## 5. Complete Unique CVE Inventory (`routeshield-tls-staging-db`)

**Summary:** `95` total rows = `35` unique Debian 13 (`trixie`) + PGDG CVEs (`1` CRITICAL, `34` HIGH, `0` fixable packages remaining, **`0` `gosu` CVEs**). PostgreSQL exposes **`ports: []`** (internal Docker network `db:5432` only).

| CVE ID | Severity | Packages & Installed Version | Upstream Fix | Exposure & Exploitability | Compensating Control & Owner Action |
|---|---|---|---|---|---|
| **`CVE-2026-6653`** | **CRITICAL** | `libxml2` (`2.12.7+dfsg+really2.9.14-2.1+deb13u3`) | **`NO_FIX`** | **Low Runtime Reachability / Critical Advisory:** Use-after-free DoS via crafted XML input. `grep` across `backend/ner/` confirms `0` calls to `ST_GeomFromGML`, `ST_GeomFromKML`, `xmlparse`, `ElementTree`, or `lxml`; API strictly uses `ST_AsGeoJSON`, `ST_GeomFromGeoJSON`, `ST_AsMVT`, and `ST_AsBinary`. Direct TCP `5432` is blocked from internet. | Network-isolated (`ports: []`), least-privilege `ner_web` DB role (no superuser, no raw SQL input). **Requires explicit system-owner acceptance + Debian security tracking to upgrade `libxml2` on release.** |
| `CVE-2025-69720` | HIGH | `libncursesw6`, `libtinfo6`, `ncurses-base`, `ncurses-bin` (`6.5+20250216-2`) | `NO_FIX` | **Not Exposed:** Terminal library; no untrusted TTY exposed. | DB private bridge only. |
| `CVE-2026-107494`, `CVE-2026-124709` | HIGH | `libssl3t64`, `openssl`, `openssl-provider-legacy` (`3.5.9-1~deb13u1`) | `NO_FIX` | **Not Exposed:** OpenSSL QUIC frame/stream DoS; PostgreSQL uses TCP wire protocol over Docker bridge. | Private network isolation (`ports: []`). |
| `CVE-2026-113351`, `CVE-2026-115506`, `CVE-2026-117610`, `CVE-2026-118370` | HIGH | `libexpat1` (`2.9.0-1~deb13u1`) | `NO_FIX` | **Not Exposed:** XML parsing DoS inside GDAL/PostgreSQL dependency tree; application submits parameterized SQL/GeoJSON only. | Strict input validation (`Pydantic`), `ner_web` non-privileged DB role. |
| `CVE-2026-115504` | HIGH | `libcfitsio10t64` (`4.6.2-2`) | `NO_FIX` | **Not Exposed:** FITS astronomy raster driver in `libgdal39`; PostGIS raster FITS imports disabled/unused. | GDAL CLI/raster uploads not exposed to web API. |
| `CVE-2026-119373`, `CVE-2026-119374`, `CVE-2026-119379` | HIGH | `libsqlite3-0` (`3.46.1-7+deb13u2`) | `NO_FIX` | **Not Exposed:** SQLite FTS5/changeset issues pulled via PROJ/GDAL runtime libraries; PostgreSQL never opens untrusted `.sqlite` files. | No arbitrary spatial file upload into PostgreSQL/GDAL. |
| `CVE-2026-12064`, `CVE-2026-8458` | HIGH | `libcurl3t64-gnutls`, `libcurl4t64` (`8.14.1-2+deb13u7`) | `NO_FIX` | **Not Exposed:** GDAL/VSI remote HTTP/SFTP client; DB container performs zero outbound curl requests at runtime. | No internet-exposed DB port; VSI `/vsicurl/` disabled. |
| `CVE-2026-16742` | HIGH | `libsystemd-shared`, `libsystemd0`, `libudev1`, `systemd` (`257.13-1~deb13u1`) | `NO_FIX` | **Not Exposed:** `systemd-homed` local escalation; container does not run `systemd`. | Non-root runtime via rebuilt `gosu`. |
| `CVE-2026-24882` | HIGH | `dirmngr`, `gnupg`, `gnupg-l10n`, `gpg`, `gpg-agent`, `gpgconf`, `gpgsm` (`2.4.7-21+deb13u1*`) | `NO_FIX` | **Not Exposed:** GnuPG `tpm2daemon` stack overflow; `tpm2daemon` not running. | Container has no TPM hardware device or untrusted local users. |
| `CVE-2026-36849`, `CVE-2026-52490` | HIGH | `libtiff6` (`4.7.0-3+deb13u3`) | `NO_FIX` | **Not Exposed:** GDAL/TIFF decoder issues; DB executes zero TIFF/raster imports on user input. | No raster upload endpoints. |
| `CVE-2026-49014`, `CVE-2026-8086`, `CVE-2026-8087` | HIGH | `gdal-data`, `gdal-plugins`, `libgdal39` (`3.13.3+dfsg-2.pgdg13+1`) | `NO_FIX` | **Not Exposed:** Transitive GDAL vector/netCDF drivers pulled by `postgresql-16-postgis-3`; app invokes zero GDAL driver parsers. | Read/write access restricted to validated SQL tables via `ner_web`. |
| `CVE-2026-54369` | HIGH | `libacl1` (`2.3.2-2+b1`) | `NO_FIX` | **Not Exposed:** Local symlink ACL traversal. | DB container runs isolated without host ACL manipulation. |
| `CVE-2026-73515` | HIGH | `postgresql-16-postgis-3`, `postgresql-16-postgis-3-scripts` (`3.7.0+dfsg-2.pgdg13+1`) | `NO_FIX` | **Not Exposed:** PostGIS `ST_FromFlatGeobuf` malformed buffer disclosure; `backend/ner` does not expose `FlatGeobuf` SQL functions. | `grep` verified zero FlatGeobuf calls; strict parameterized queries only. |
| `CVE-2026-74860`, `CVE-2026-86138`, `CVE-2026-86139`, `CVE-2026-86140`, `CVE-2026-86142`, `CVE-2026-86143`, `CVE-2026-86144` | HIGH | `libxml2` (`2.12.7+dfsg+really2.9.14-2.1+deb13u3`) | `NO_FIX` | **Not Exposed:** XML parser/xpath/URI buffer issues in transitive `libxml2`; `backend/ner` executes zero PostGIS XML/GML/KML functions. | Network-isolated DB (`ports: []`), role separation, monitor Debian security tracker for `libxml2` DSA. |
| `CVE-2026-76642`, `CVE-2026-78408`, `CVE-2026-78409`, `CVE-2026-78410` | HIGH | `util-linux` suite (`2.41.5-0+deb13u1`) | `NO_FIX` | **Not Exposed:** Host mount/`nsenter` local privilege escalation; no container mount privileges. | Unprivileged `postgres` process post-entrypoint (`gosu`), private network. |
| `CVE-2026-9538` | HIGH | `perl`, `perl-base`, `perl-modules-5.40`, `libperl5.40` (`5.40.1-6+deb13u1`) | `NO_FIX` | **Not Exposed:** `Archive::Tar` crafted tarball DoS; unused in DB runtime. | Private network isolation, automated backups run cleanly on host/admin script. |

---

## 6. Risk Sign-Off Requirement

| Risk ID | Owner | Accepted For Bounded Public Research / Demo Staging? | Blocking Unrestricted Internet Exposure Until Signed? | Sign-Off Status |
|---|---|---|---|---|
| **RSK-DB-001** (`CVE-2026-6653` unpatched Debian `libxml2` `CRITICAL` in PostGIS base image) | System / Release Owner | Conditionally Mitigated (`ports: []` + non-XML SQL + `ner_web` least-privilege) | **YES** | **PENDING EXPLICIT OWNER APPROVAL** |
| **RSK-WEB-001** (`CVE-2026-78661` / `CVE-2026-116587` in Caddy `2.11-alpine`) | Infrastructure Owner | Mitigated (`file_server` / reverse-proxy only; no JWK/HTML parser enabled) | No (upgrade on next Caddy release) | Pending routine patch cycle |
| **RSK-API-001** (`13` unpatched Debian `trixie` base libs, `0` CRITICAL) | Platform Security Owner | Mitigated (`uid=10001` non-root, `0` Python CVEs) | No | Pending routine base rebuild |
