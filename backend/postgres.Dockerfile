FROM golang:alpine AS gosu-builder
# Compile gosu with current Go 1.27+ stdlib to eliminate legacy Go stdlib CVEs in upstream Debian gosu.
RUN CGO_ENABLED=0 go install -ldflags='-s -w' github.com/tianon/gosu@29b939aa5bd4

FROM postgres:16-trixie
COPY --from=gosu-builder /go/bin/gosu /usr/local/bin/gosu
RUN apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends postgresql-16-postgis-3 postgresql-16-pgrouting \
  && rm -rf /var/lib/apt/lists/* \
  && rm -f /etc/ssl/private/ssl-cert-snakeoil.key /etc/ssl/certs/ssl-cert-snakeoil.pem
