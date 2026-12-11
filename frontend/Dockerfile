FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM caddy:2.11-alpine
RUN apk upgrade --no-cache && apk add --no-cache libcap \
  && adduser -D -H -u 10001 caddy \
  && setcap cap_net_bind_service=+ep /usr/bin/caddy \
  && install -d -o caddy -g caddy /srv /config /data /etc/caddy
COPY --chown=caddy:caddy Caddyfile /etc/caddy/Caddyfile
COPY --from=build --chown=caddy:caddy /app/dist /srv
USER caddy
