# syntax=docker/dockerfile:1.4

FROM oven/bun:1 AS deps
WORKDIR /app

COPY package.json bun.lock turbo.json ./
COPY apps/web/package.json ./apps/web/
COPY packages ./packages/
RUN bun install --frozen-lockfile --ignore-scripts

FROM oven/bun:1 AS build-packages
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV SKIP_ENSURE_ENV=1
ENV SKIP_CLEAN_NEXT=1

ARG TMDB_API_KEY
ARG CAP_API_ENDPOINT
# Baked into Next assetPrefix at build time (next.config.mjs). Default keeps the
# current CDN; pass an empty string to serve /_next/static from the site origin.
ARG NEXT_PUBLIC_CDN_ORIGIN=https://cdn.tvtvme.com
# Umami script host baked at build time (lib/constants.ts). The tvtvme cutover passes
# https://analytics.tvtvme.com only once that host is live; empty falls back to this default.
ARG NEXT_PUBLIC_UMAMI_URL=https://analytics.tvtvme.com
# Stream split (lib/stream-origin.ts): playback proxies + discovery SSE go to this
# host instead of the page origin (which sits behind the Bunny HTML CDN). Empty = off.
ARG NEXT_PUBLIC_STREAM_ORIGIN=
ARG SKIP_PLAYER_BUILD=0
ARG TURBO_TEAM=tvtvme
ARG TURBO_API=
ARG TURBO_DOCKER_NETWORK=
ENV TMDB_API_KEY=$TMDB_API_KEY
ENV CAP_API_ENDPOINT=$CAP_API_ENDPOINT
ENV NEXT_PUBLIC_CDN_ORIGIN=$NEXT_PUBLIC_CDN_ORIGIN
ENV NEXT_PUBLIC_UMAMI_URL=$NEXT_PUBLIC_UMAMI_URL
ENV NEXT_PUBLIC_STREAM_ORIGIN=$NEXT_PUBLIC_STREAM_ORIGIN
ENV TURBO_TEAM=$TURBO_TEAM
ENV TURBO_API=$TURBO_API
ENV TURBO_DOCKER_NETWORK=$TURBO_DOCKER_NETWORK

COPY --from=deps /app/node_modules ./node_modules
COPY package.json bun.lock turbo.json ./
COPY apps/web ./apps/web
COPY packages ./packages
COPY --chmod=755 scripts/docker-turbo.sh ./scripts/docker-turbo.sh
COPY --from=deps /app/packages/calluspirates-shared/node_modules ./packages/calluspirates-shared/node_modules
COPY --from=deps /app/packages/playback/node_modules ./packages/playback/node_modules
COPY --from=deps /app/packages/player/node_modules ./packages/player/node_modules
RUN test -f packages/player/dist/wasm/movi.js || (echo "missing packages/player/dist/wasm/movi.js — run: bunx turbo build:wasm --filter=@tvtvme/player" && exit 1)
RUN node apps/web/scripts/prepare-anime-mappings.mjs
RUN --mount=type=cache,target=/app/.turbo \
    --mount=type=secret,id=TURBO_TOKEN,required=false \
    ./scripts/docker-turbo.sh build --filter=@calluspirates/shared --filter=@tvtvme/playback
RUN --mount=type=cache,target=/app/.turbo \
    --mount=type=secret,id=TURBO_TOKEN,required=false \
    if [ "$SKIP_PLAYER_BUILD" = "1" ] && \
      [ -f packages/player/dist/element.js ] && \
      [ -f packages/player/dist/wasm/movi.js ] && \
      node packages/player/scripts/copy-vendor.mjs; then \
      echo "[build] standalone player bundle present — copied vendor chunks without a rebuild"; \
    else \
      echo "[build] player bundle missing or still tsc output — building @tvtvme/player"; \
      ./scripts/docker-turbo.sh build --filter=@tvtvme/player --only; \
    fi

FROM build-packages AS builder
RUN cd apps/web && bun install --foreground-scripts sharp @img/sharp-linux-x64
RUN cd apps/web && bun run hubs:refresh
RUN --mount=type=cache,target=/app/.turbo \
    --mount=type=cache,target=/app/apps/web/.next/cache \
    --mount=type=secret,id=TURBO_TOKEN,required=false \
    ./scripts/docker-turbo.sh build:docker --filter=@tvtvme/web

FROM node:24.15.0-slim AS runner
WORKDIR /app

# Bootstrap HTTPS with Node's bundled roots until ca-certificates is installed.
RUN node -p 'require("node:tls").rootCertificates.join("\n")' > /tmp/apt-ca-certificates.crt \
  && sed -i 's|^URIs: http://deb.debian.org/|URIs: https://deb.debian.org/|' /etc/apt/sources.list.d/debian.sources \
  && apt-get -o Acquire::https::CaInfo=/tmp/apt-ca-certificates.crt -o APT::Update::Error-Mode=any update \
  && apt-get -o Acquire::https::CaInfo=/tmp/apt-ca-certificates.crt install -y --no-install-recommends ca-certificates curl ffmpeg \
  && rm -rf /var/lib/apt/lists/* /tmp/apt-ca-certificates.crt

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_OPTIONS=--max-old-space-size=3840
ENV HOSTNAME=0.0.0.0
ENV PORT=8080

COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /app/apps/web/public ./apps/web/public
COPY --from=builder /app/apps/web/node_modules/@ffmpeg/core/dist/umd ./apps/web/node_modules/@ffmpeg/core/dist/umd
COPY --from=builder /app/apps/web/data/anime-mappings ./apps/web/data/anime-mappings

WORKDIR /app/apps/web

EXPOSE 8080

CMD ["node", "server.js"]
