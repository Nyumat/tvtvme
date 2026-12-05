#!/usr/bin/env bash
# Usage (from repo root):
#   bun run bp                 # build linux/amd64 + push to registry
#   ./scripts/deploy.sh serve  # on leetbot: pull, replace container
#   ./scripts/deploy.sh stop   # stop app container
#
# Override defaults:
#   DOCKER_IMAGE=whotypes/tvtvme:latest CONTAINER_NAME=tvtvme \
#   ENV_FILE="$HOME/apps/tvtvme/.env" \
#   DEPLOY_FROM_GIT=1 \
#   ./scripts/deploy.sh serve

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -n "${TVTVME_ROOT:-}" ]]; then
  ROOT="$TVTVME_ROOT"
elif [[ "$(basename "$SCRIPT_DIR")" == "scripts" ]]; then
  ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
else
  ROOT="$SCRIPT_DIR"
fi

# shellcheck disable=SC1091
source "$SCRIPT_DIR/deploy-lib.sh"

DOCKER_REPO="${DOCKER_REPO:-whotypes/tvtvme}"
DOCKER_IMAGE="${DOCKER_IMAGE:-$DOCKER_REPO:latest}"
DEPLOY_HISTORY_FILE="${DEPLOY_HISTORY_FILE:-$ROOT/deployments.jsonl}"
CONTAINER_NAME="${CONTAINER_NAME:-tvtvme}"
DOCKER_NETWORK="${DOCKER_NETWORK:-betterome}"
ENV_FILE="${ENV_FILE:-$HOME/apps/tvtvme/.env}"
BUILD_ENV_FILE="${BUILD_ENV_FILE:-$ROOT/.env.prod}"
CONTAINER_APP_PORT="${CONTAINER_APP_PORT:-8080}"
NGINX_UPSTREAM_FILE="${NGINX_UPSTREAM_FILE:-/etc/nginx/conf.d/tvtvme-upstream.conf}"
BLUE_PORT="${BLUE_PORT:-8081}"
GREEN_PORT="${GREEN_PORT:-8082}"
HEALTH_WAIT_SECONDS="${HEALTH_WAIT_SECONDS:-60}"
DRAIN_SECONDS="${DRAIN_SECONDS:-95}"
DEPLOY_LOCK_FILE="${DEPLOY_LOCK_FILE:-$ROOT/.deploy.lock}"
PREVIEW_IMAGE="tvtvme-preview:local"
PREVIEW_CONTAINER="tvtvme-preview-local"
PREVIEW_PORT="${PREVIEW_PORT:-9080}"
PREVIEW_ENV_FILE="${PREVIEW_ENV_FILE:-$ROOT/.env.prod}"

CONTAINER_MEMORY="${CONTAINER_MEMORY:-4200m}"
CONTAINER_MEMORY_SWAP="${CONTAINER_MEMORY_SWAP:-4200m}"
CONTAINER_HEALTH_INTERVAL="${CONTAINER_HEALTH_INTERVAL:-30s}"
CONTAINER_HEALTH_TIMEOUT="${CONTAINER_HEALTH_TIMEOUT:-5s}"
CONTAINER_HEALTH_RETRIES="${CONTAINER_HEALTH_RETRIES:-5}"
CONTAINER_HEALTH_START_PERIOD="${CONTAINER_HEALTH_START_PERIOD:-45s}"

cmd="${1:-}"
if [[ -z "$cmd" ]]; then
  echo "usage: $0 bp | serve | stop | history | current | preview-build | preview-serve | preview-stop" >&2
  exit 1
fi

load_build_env() {
  if [[ ! -f "$BUILD_ENV_FILE" ]]; then
    echo "build env file not found: $BUILD_ENV_FILE" >&2
    exit 1
  fi
  set -a
  # shellcheck disable=SC1090
  source "$BUILD_ENV_FILE"
  set +a
}

player_wasm_path() {
  printf '%s/packages/player/dist/wasm/movi.js' "$ROOT"
}

player_vendor_dir() {
  printf '%s/apps/web/public/vendor/player' "$ROOT"
}

player_vendor_element_path() {
  printf '%s/element.js' "$(player_vendor_dir)"
}

# tsc barrels use `from "./utils/Logger"`. Browsers 404 those URLs.
player_source_is_browser_bundle() {
  local source="$1"
  [[ -f "$source" ]] || return 1
  if grep -E '(from[[:space:]]+|import[[:space:]]*\()["'\'']\./[^"'\'']+["'\'']' "$source" \
    | grep -vE '\.(js|mjs|cjs|json|wasm)["'\'']' \
    | grep -q .; then
    return 1
  fi
}

player_vendor_chunks_ready() {
  local vendor source rel imports
  vendor="$(player_vendor_dir)"
  [[ -f "$vendor/element.js" ]] || return 1
  player_source_is_browser_bundle "$vendor/element.js" || return 1
  for source in "$vendor/element.js" "$vendor/compat.js"; do
    [[ -f "$source" ]] || continue
    player_source_is_browser_bundle "$source" || return 1
    imports="$(grep -oE '\./[^[:space:]"'"'"']+\.js' "$source" | sed 's|^\./||' | sort -u || true)"
    while IFS= read -r rel; do
      [[ -n "$rel" ]] || continue
      [[ -f "$vendor/$rel" ]] || return 1
    done <<< "$imports"
  done
}

player_artifacts_ready() {
  [[ -f "$(player_wasm_path)" ]] || return 1
  player_source_is_browser_bundle "$ROOT/packages/player/dist/element.js" || return 1
  player_vendor_chunks_ready
}

maybe_build_player_artifacts() {
  if [[ "${FORCE_PLAYER_BUILD:-}" == "1" ]]; then
    echo "FORCE_PLAYER_BUILD=1 — rebuilding player + wasm"
    "$ROOT/scripts/turbo-remote-cache.sh" run build --filter=@tvtvme/player
    return
  fi

  if player_artifacts_ready; then
    echo "player wasm present — publishing vendor chunks, skipping wasm rebuild"
    node "$ROOT/packages/player/scripts/copy-vendor.mjs"
    return
  fi

  if [[ ! -f "$(player_wasm_path)" ]]; then
    echo "wasm missing — building @tvtvme/player wasm (needs docker)"
    "$ROOT/scripts/turbo-remote-cache.sh" run build:wasm --filter=@tvtvme/player
  fi

  if [[ -f "$ROOT/packages/player/dist/element.js" ]]; then
    echo "vendor player chunks missing — copying from player dist"
    node "$ROOT/packages/player/scripts/copy-vendor.mjs"
    if player_artifacts_ready; then
      return
    fi
  fi

  echo "vendor player missing — building @tvtvme/player"
  "$ROOT/scripts/turbo-remote-cache.sh" run build --filter=@tvtvme/player
}

copy_player_artifacts_into() {
  local dest="$1"

  if [[ -d "$ROOT/packages/player/dist" ]]; then
    mkdir -p "$dest/packages/player/dist/wasm"
    find "$ROOT/packages/player/dist" -maxdepth 1 -type f -name '*.js' -exec cp {} "$dest/packages/player/dist/" \;
    if [[ -f "$(player_wasm_path)" ]]; then
      cp "$(player_wasm_path)" "$dest/packages/player/dist/wasm/movi.js"
    fi
  fi

  if [[ -d "$ROOT/apps/web/public/vendor/player" ]]; then
    mkdir -p "$dest/apps/web/public/vendor/player"
    cp -R "$ROOT/apps/web/public/vendor/player/." "$dest/apps/web/public/vendor/player/"
  fi
}

prepare_git_archive_context() {
  local context_dir
  context_dir="$(mktemp -d "${TMPDIR:-/tmp}/tvtvme-build.XXXXXX")"
  git -C "$ROOT" archive HEAD | tar -x -C "$context_dir"
  copy_player_artifacts_into "$context_dir"
  printf '%s' "$context_dir"
}

resolve_build_context() {
  if [[ "${DEPLOY_FROM_GIT:-}" == "1" ]]; then
    echo "DEPLOY_FROM_GIT=1 — docker build uses committed tree only"
    prepare_git_archive_context
    return
  fi

  printf '%s' "$ROOT"
}

load_turbo_build_env() {
  local file
  file="$(mktemp "${TMPDIR:-/tmp}/tvtvme-turbo-env.XXXXXX")"
  chmod 600 "$file"
  if "$ROOT/scripts/turbo-remote-cache.sh" write-env "$file"; then
    # shellcheck disable=SC1090
    source "$file"
  else
    echo "turbo remote cache: unavailable, image build uses the local BuildKit cache only" >&2
    unset TURBO_TOKEN || true
  fi
  rm -f "$file"
}

build_image() {
  local build_context="$1"
  shift
  local skip_player_build=0
  if [[ "${SKIP_PLAYER_BUILD:-}" == "1" ]] || player_artifacts_ready; then
    skip_player_build=1
  fi

  load_turbo_build_env

  local -a turbo_args=()
  if [[ -n "${TURBO_TOKEN:-}" ]]; then
    turbo_args+=(--secret "id=TURBO_TOKEN,env=TURBO_TOKEN")
    turbo_args+=(--build-arg "TURBO_TEAM=${TURBO_TEAM:-tvtvme}")
    turbo_args+=(--build-arg "TURBO_API=${TURBO_API:-http://127.0.0.1:2999}")
    case "${TURBO_API:-}" in
      *127.0.0.1*|*localhost*)
        if [[ "$(uname -s)" == "Linux" ]]; then
          turbo_args+=(--network=host)
          turbo_args+=(--build-arg TURBO_DOCKER_NETWORK=host)
        fi
        ;;
    esac
  fi
  turbo_args+=(--add-host=host.docker.internal:host-gateway)

  DOCKER_BUILDKIT=1 docker build --platform linux/amd64 \
    --build-arg TMDB_API_KEY="${TMDB_API_KEY:-}" \
    --build-arg CAP_API_ENDPOINT="${CAP_API_ENDPOINT:-}" \
    --build-arg NEXT_PUBLIC_CDN_ORIGIN="${NEXT_PUBLIC_CDN_ORIGIN-https://cdn.tvtvme.com}" \
    --build-arg NEXT_PUBLIC_UMAMI_URL="${NEXT_PUBLIC_UMAMI_URL:-https://analytics.tvtvme.com}" \
    --build-arg NEXT_PUBLIC_STREAM_ORIGIN="${NEXT_PUBLIC_STREAM_ORIGIN:-}" \
    --build-arg SKIP_PLAYER_BUILD="$skip_player_build" \
    --cache-from "$DOCKER_REPO:latest" \
    "${turbo_args[@]}" \
    "$@" "$build_context" < /dev/null
}

build_push() {
  resolve_deploy_git_meta || true
  if [[ -n "${DEPLOY_SHA:-}" ]]; then
    DOCKER_IMAGE="$DOCKER_REPO:$DEPLOY_SHA"
  fi

  if [[ "${SKIP_SCRAPE_STACK:-}" != "1" ]]; then
    "$ROOT/scripts/bootstrap-scrape-vpn.sh" ensure-local
  else
    echo "SKIP_SCRAPE_STACK=1 — scrape bootstrap skipped"
  fi
  cd "$ROOT"
  load_build_env

  maybe_build_player_artifacts

  local -a tags=(-t "$DOCKER_IMAGE")
  if [[ -n "${DEPLOY_SHA:-}" && "$DOCKER_IMAGE" != "$DOCKER_REPO:latest" ]]; then
    tags+=(-t "$DOCKER_REPO:latest")
  fi

  local skip_player_build=0
  if [[ "${SKIP_PLAYER_BUILD:-}" == "1" ]] || player_artifacts_ready; then
    skip_player_build=1
  fi

  docker pull "$DOCKER_REPO:latest" < /dev/null >/dev/null 2>&1 || true

  local build_context=""
  local cleanup_context=0
  build_context="$(resolve_build_context)"
  if [[ "${DEPLOY_FROM_GIT:-}" == "1" ]]; then
    cleanup_context=1
  fi

  if ! build_image "$build_context" "${tags[@]}"; then
    if [[ "$cleanup_context" == "1" ]]; then
      rm -rf "$build_context"
    fi
    exit 1
  fi

  if [[ "$cleanup_context" == "1" ]]; then
    rm -rf "$build_context"
  fi

  docker push "$DOCKER_IMAGE" < /dev/null
  if [[ -n "${DEPLOY_SHA:-}" && "$DOCKER_IMAGE" != "$DOCKER_REPO:latest" ]]; then
    docker push "$DOCKER_REPO:latest" < /dev/null
  fi
  echo "pushed $DOCKER_IMAGE"
}

preview_build() {
  cd "$ROOT"
  BUILD_ENV_FILE="$PREVIEW_ENV_FILE"
  load_build_env
  maybe_build_player_artifacts
  build_image "$ROOT" -t "$PREVIEW_IMAGE" \
    --label tvtvme.preview=local \
    --label "tvtvme.preview.fingerprint=${DEPLOY_DESK_FINGERPRINT:-}"
  echo "built $PREVIEW_IMAGE locally (no push)"
}

preview_stop() {
  docker info >/dev/null
  if docker container inspect "$PREVIEW_CONTAINER" >/dev/null 2>&1; then
    local owner
    owner="$(docker container inspect "$PREVIEW_CONTAINER" --format '{{index .Config.Labels "tvtvme.preview"}}')"
    if [[ "$owner" != "local" ]]; then
      echo "refusing to remove container without the local preview label: $PREVIEW_CONTAINER" >&2
      return 1
    fi
    docker rm -f "$PREVIEW_CONTAINER" >/dev/null
  fi
  echo "stopped local preview"
}

preview_serve() {
  if [[ ! "$PREVIEW_PORT" =~ ^[0-9]+$ ]] || ((10#$PREVIEW_PORT < 1 || 10#$PREVIEW_PORT > 65535)); then
    echo "invalid PREVIEW_PORT" >&2
    return 1
  fi
  [[ -f "$PREVIEW_ENV_FILE" ]] || { echo "preview env file missing: $PREVIEW_ENV_FILE" >&2; return 1; }
  docker image inspect "$PREVIEW_IMAGE" >/dev/null
  preview_stop
  # Check occupancy without starting a listener. Docker's bind is the final race-safe check.
  if command -v lsof >/dev/null 2>&1; then
    if lsof -nP -iTCP:"$PREVIEW_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
      echo "preview port $PREVIEW_PORT is already in use" >&2; return 1
    fi
  elif command -v ss >/dev/null 2>&1; then
    if ss -ltnH | awk '{print $4}' | grep -Eq "(^|:)${PREVIEW_PORT}$"; then
      echo "preview port $PREVIEW_PORT is already in use" >&2; return 1
    fi
  else
    echo "lsof or ss is required to check the preview port" >&2; return 1
  fi
  docker run -d --name "$PREVIEW_CONTAINER" --restart no --init \
    --label tvtvme.preview=local \
    --memory "$CONTAINER_MEMORY" --pids-limit 256 \
    --security-opt no-new-privileges --cap-drop ALL \
    --health-cmd 'curl -fsS --max-time 5 http://127.0.0.1:8080/api/healthz || exit 1' \
    --health-interval 5s --health-timeout 5s --health-retries 12 --health-start-period 10s \
    --log-opt max-size=10m --log-opt max-file=2 \
    --add-host host.docker.internal:host-gateway \
    -p "127.0.0.1:${PREVIEW_PORT}:8080" --env-file "$PREVIEW_ENV_FILE" \
    -e NODE_ENV=production -e HOSTNAME=0.0.0.0 -e PORT=8080 "$PREVIEW_IMAGE"
  local deadline health
  deadline=$((SECONDS + HEALTH_WAIT_SECONDS))
  while ((SECONDS < deadline)); do
    health="$(docker container inspect "$PREVIEW_CONTAINER" --format '{{.State.Health.Status}}')"
    if [[ "$health" == "healthy" ]]; then
      if ! verify_scrape_api_route "$PREVIEW_CONTAINER" 8080; then
        docker logs --tail 60 "$PREVIEW_CONTAINER" >&2
        preview_stop
        echo "preview failed scrape route verification" >&2
        return 1
      fi
      echo "preview ready at http://127.0.0.1:$PREVIEW_PORT"
      return 0
    fi
    [[ "$health" == "unhealthy" ]] && break
    sleep 2
  done
  docker logs --tail 60 "$PREVIEW_CONTAINER" >&2
  preview_stop
  echo "preview failed its health check" >&2
  return 1
}

acquire_deploy_lock() {
  exec 9>"$DEPLOY_LOCK_FILE"
  if ! flock -n 9; then
    echo "another tvtvme deploy is already running" >&2
    exit 1
  fi
}

sync_nginx_site_configs() {
  local limits_src="$ROOT/scripts/nginx-tvtvme-limits.conf"
  local site_src="$ROOT/scripts/nginx-tvtvme.conf"
  local crowdsec_src="$ROOT/scripts/nginx-crowdsec-bouncer.conf"
  local limits_dest="/etc/nginx/conf.d/tvtvme-limits.conf"
  local crowdsec_dest="/etc/nginx/conf.d/crowdsec-bouncer.conf"
  local site_dest="/etc/nginx/sites-available/tvtvme"

  if [[ -f "$limits_src" ]]; then
    sudo cp "$limits_src" "$limits_dest"
  fi
  # tvtvme_api_cache is defined in the limits file; nginx-cache.conf is reference only.
  if [[ -f "$crowdsec_src" ]]; then
    sudo cp "$crowdsec_src" "$crowdsec_dest"
  fi
  if [[ -f "$site_src" ]]; then
    sudo cp "$site_src" "$site_dest"
    sudo ln -sf "$site_dest" /etc/nginx/sites-enabled/tvtvme 2>/dev/null || true
  fi
}

ensure_runtime_infra() {
  sync_nginx_site_configs
  TVTVME_ROOT="$ROOT" APP_ENV_FILE="$ENV_FILE" \
    "$ROOT/scripts/reconcile-prod-infra.sh" ensure
  CAP_ENV_FILE="$ENV_FILE" "$ROOT/scripts/reconcile-cap.sh" ensure
  chmod +x "$ROOT/scripts/reconcile-crowdsec.sh" "$ROOT/scripts/lock-cap-cors.sh" 2>/dev/null || true
  if [[ -x "$ROOT/scripts/reconcile-crowdsec.sh" ]]; then
    CROWDSEC_ENV_FILE="$ENV_FILE" "$ROOT/scripts/reconcile-crowdsec.sh" ensure || true
  fi
  if [[ -x "$ROOT/scripts/lock-cap-cors.sh" ]]; then
    CAP_ENV_FILE="$ENV_FILE" "$ROOT/scripts/lock-cap-cors.sh" "$ENV_FILE" || true
  fi
}

serve() {
  acquire_deploy_lock
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "env file not found: $ENV_FILE (set ENV_FILE=...)" >&2
    exit 1
  fi

  if [[ -z "${DEPLOY_SHA:-}" && "$DOCKER_IMAGE" == *:* ]]; then
    DEPLOY_SHA="${DOCKER_IMAGE##*:}"
  fi
  if [[ -n "${DEPLOY_SHA:-}" && -z "${DEPLOY_SHORT_SHA:-}" ]]; then
    DEPLOY_SHORT_SHA="${DEPLOY_SHA:0:7}"
  fi
  DEPLOY_MESSAGE="${DEPLOY_MESSAGE:-}"
  DEPLOY_AUTHOR="${DEPLOY_AUTHOR:-}"
  DEPLOY_SOURCE="${DEPLOY_SOURCE:-local}"

  ensure_runtime_infra
  if [[ "${SKIP_RUNTIME_VERIFY:-}" != "1" ]]; then
    # shellcheck disable=SC1091
    source "$ROOT/scripts/infra-health.sh"
    if ! infra_verify_all_dependencies; then
      echo "production dependency verification failed; deploy aborted" >&2
      exit 1
    fi
  fi
  if [[ "${SKIP_DOCKER_PULL:-}" != "1" ]]; then
    sudo docker pull "$DOCKER_IMAGE"
  fi

  local current_port target_port candidate old_name upstream_backup
  current_port="$(sudo sed -nE 's/^[[:space:]]*server[[:space:]]+127\.0\.0\.1:([0-9]+);/\1/p' "$NGINX_UPSTREAM_FILE" 2>/dev/null | head -n 1)"
  if [[ "$current_port" == "$BLUE_PORT" ]]; then
    target_port="$GREEN_PORT"
  else
    target_port="$BLUE_PORT"
  fi

  candidate="${CONTAINER_NAME}-next"
  old_name="${CONTAINER_NAME}-previous-$(date -u +%Y%m%dT%H%M%SZ)"
  sudo docker rm -f "$candidate" 2>/dev/null || true
  if sudo ss -ltnH | awk '{print $4}' | grep -Eq "(^|:)${target_port}$"; then
    echo "target port is already in use: $target_port" >&2
    exit 1
  fi

  local deploy_at safe_message safe_author
  deploy_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  safe_message="$(label_safe "${DEPLOY_MESSAGE:-}")"
  safe_author="$(label_safe "${DEPLOY_AUTHOR:-}")"

  sudo docker run -d \
    --name "$candidate" \
    --restart unless-stopped \
    --init \
    --memory "${CONTAINER_MEMORY}" \
    --memory-swap "${CONTAINER_MEMORY_SWAP}" \
    --pids-limit 256 \
    --stop-timeout 30 \
    --label "tvtvme.deploy.sha=${DEPLOY_SHA:-unknown}" \
    --label "tvtvme.deploy.short_sha=${DEPLOY_SHORT_SHA:-${DEPLOY_SHA:-unknown}}" \
    --label "tvtvme.deploy.message=${safe_message}" \
    --label "tvtvme.deploy.author=${safe_author}" \
    --label "tvtvme.deploy.at=${deploy_at}" \
    --label "tvtvme.deploy.source=${DEPLOY_SOURCE:-local}" \
    --health-cmd "curl -fsS --max-time 5 http://127.0.0.1:${CONTAINER_APP_PORT}/api/healthz || exit 1" \
    --health-interval "${CONTAINER_HEALTH_INTERVAL}" \
    --health-timeout "${CONTAINER_HEALTH_TIMEOUT}" \
    --health-retries "${CONTAINER_HEALTH_RETRIES}" \
    --health-start-period "${CONTAINER_HEALTH_START_PERIOD}" \
    --log-opt max-size=20m \
    --log-opt max-file=3 \
    --network "$DOCKER_NETWORK" \
    -p "127.0.0.1:${target_port}:${CONTAINER_APP_PORT}" \
    --env-file "$ENV_FILE" \
    -e NODE_ENV=production \
    -e HOSTNAME=0.0.0.0 \
    -e "PORT=${CONTAINER_APP_PORT}" \
    "$DOCKER_IMAGE"

  local deadline health
  deadline=$((SECONDS + HEALTH_WAIT_SECONDS))
  while ((SECONDS < deadline)); do
    health="$(sudo docker inspect "$candidate" --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}')"
    [[ "$health" == "healthy" ]] && break
    if [[ "$health" == "unhealthy" ]]; then
      sudo docker logs --tail 100 "$candidate" >&2
      sudo docker rm -f "$candidate" >/dev/null
      exit 1
    fi
    sleep 2
  done
  health="$(sudo docker inspect "$candidate" --format '{{.State.Health.Status}}')"
  if [[ "$health" != "healthy" ]]; then
    echo "candidate did not become healthy within ${HEALTH_WAIT_SECONDS}s" >&2
    sudo docker logs --tail 100 "$candidate" >&2
    sudo docker rm -f "$candidate" >/dev/null
    exit 1
  fi

  if ! verify_scrape_api_route "$candidate" "${CONTAINER_APP_PORT}"; then
    echo "candidate failed scrape route verification" >&2
    sudo docker logs --tail 100 "$candidate" >&2
    sudo docker rm -f "$candidate" >/dev/null
    exit 1
  fi

  local warm_script="$ROOT/apps/web/scripts/warm-isr.mjs"
  if [[ -f "$warm_script" ]]; then
    echo "warming ISR routes on 127.0.0.1:${target_port}"
    WARM_BASE_URL="http://127.0.0.1:${target_port}" node "$warm_script" || true
  fi

  if sudo docker network inspect calluspirates-net >/dev/null 2>&1; then
    sudo docker network connect calluspirates-net "$candidate" 2>/dev/null || true
  fi

  upstream_backup="$(mktemp)"
  if sudo test -f "$NGINX_UPSTREAM_FILE"; then
    sudo cp "$NGINX_UPSTREAM_FILE" "$upstream_backup"
  fi
  printf '# Managed by scripts/deploy.sh. This file is loaded from nginx\047s http context.\nupstream tvtvme_app {\n    server 127.0.0.1:%s;\n    keepalive 64;\n}\n\nupstream tvtvme_imgproxy {\n    server 127.0.0.1:9081;\n    keepalive 32;\n}\n' "$target_port" \
    | sudo tee "${NGINX_UPSTREAM_FILE}.next" >/dev/null
  sudo mv "${NGINX_UPSTREAM_FILE}.next" "$NGINX_UPSTREAM_FILE"

  if ! sudo nginx -t; then
    if [[ -s "$upstream_backup" ]]; then sudo cp "$upstream_backup" "$NGINX_UPSTREAM_FILE"; fi
    rm -f "$upstream_backup"
    sudo docker rm -f "$candidate" >/dev/null
    exit 1
  fi
  sudo systemctl reload nginx

  if ! curl -fsS --max-time 10 "http://127.0.0.1:${target_port}/api/healthz" >/dev/null; then
    if [[ -s "$upstream_backup" ]]; then
      sudo cp "$upstream_backup" "$NGINX_UPSTREAM_FILE"
      sudo nginx -t && sudo systemctl reload nginx
    fi
    rm -f "$upstream_backup"
    sudo docker rm -f "$candidate" >/dev/null
    echo "candidate failed its post-switch health check; upstream rolled back" >&2
    exit 1
  fi

  if ! verify_scrape_api_route "" "" "http://127.0.0.1:${target_port}"; then
    if [[ -s "$upstream_backup" ]]; then
      sudo cp "$upstream_backup" "$NGINX_UPSTREAM_FILE"
      sudo nginx -t && sudo systemctl reload nginx
    fi
    rm -f "$upstream_backup"
    sudo docker rm -f "$candidate" >/dev/null
    echo "candidate failed its post-switch scrape route check; upstream rolled back" >&2
    exit 1
  fi
  rm -f "$upstream_backup"

  if sudo docker inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
    sudo docker update --restart=no "$CONTAINER_NAME" >/dev/null
    sudo docker rename "$CONTAINER_NAME" "$old_name"
  else
    old_name=""
  fi
  sudo docker rename "$candidate" "$CONTAINER_NAME"

  if [[ -n "$old_name" ]]; then
    sudo sh -c "(sleep '$DRAIN_SECONDS'; docker rm -f '$old_name') >>/var/log/tvtvme-deploy-cleanup.log 2>&1 &"
  fi

  DEPLOY_TARGET_PORT="$target_port"
  record_deployment

  if [[ -f "$ROOT/scripts/bunny-purge-catalog.sh" ]]; then
    export_env_keys_from_file "$ENV_FILE" \
      BUNNY_API_KEY \
      BUNNY_PULL_ZONE_ID \
      BUNNY_PURGE_MODE \
      BUNNY_PURGE_PATHS \
      BUNNY_PURGE_SITE_ORIGIN
    bash "$ROOT/scripts/bunny-purge-catalog.sh"
  fi

  echo "running $CONTAINER_NAME from $DOCKER_IMAGE (127.0.0.1:${target_port}->:${CONTAINER_APP_PORT})"
  echo "deploy ${DEPLOY_SHORT_SHA:-unknown} ${DEPLOY_MESSAGE:-}"
  sudo docker logs --tail 20 "$CONTAINER_NAME"
  sudo docker ps --filter "name=${CONTAINER_NAME}" --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
}

show_current() {
  local labels sha short_sha message author deployed_at source image
  labels="$(current_deploy_labels)"
  if [[ -z "$labels" ]]; then
    echo "no running deployment"
    return 0
  fi
  IFS='|' read -r sha short_sha message author deployed_at source image <<<"$labels"
  printf 'sha=%s\nshortSha=%s\nmessage=%s\nauthor=%s\ndeployedAt=%s\nsource=%s\nimage=%s\n' \
    "$sha" "$short_sha" "$message" "$author" "$deployed_at" "$source" "$image"
}

stop_container() {
  acquire_deploy_lock
  sudo docker rm -f "$CONTAINER_NAME" 2>/dev/null || true
  sudo docker rm -f "${CONTAINER_NAME}-next" 2>/dev/null || true
  local previous ids
  ids="$(sudo docker ps -aq --filter "name=^/${CONTAINER_NAME}-previous-" || true)"
  while IFS= read -r previous; do
    [[ -n "$previous" ]] && sudo docker rm -f "$previous" >/dev/null
  done <<< "$ids"
  echo "stopped $CONTAINER_NAME"
}

case "$cmd" in
  build-push | bp) build_push ;;
  serve | deploy) serve ;;
  stop) stop_container ;;
  history) print_deploy_history "${2:-20}" ;;
  current) show_current ;;
  preview-build) preview_build ;;
  preview-serve) preview_serve ;;
  preview-stop) preview_stop ;;
  *)
    echo "unknown command: $cmd (use bp, serve, stop, history, current, or preview-build/serve/stop)" >&2
    exit 1
    ;;
esac
