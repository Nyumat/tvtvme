#!/usr/bin/env bash
# Turborepo remote cache: self-hosted on the VPS, consumed locally via SSH tunnel.
#
# Local dev (after TURBO_TOKEN is in .env.local):
#   ./scripts/turbo-remote-cache.sh remote-ensure   # start cache on SSH_HOST
#   bun run build                                 # auto-tunnel + remote cache
#
# On the VPS:
#   TVTVME_ROOT=~/apps/tvtvme ./scripts/turbo-remote-cache.sh remote-up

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

SSH_HOST="${TURBO_REMOTE_SSH_HOST:-${SSH_HOST:-leetbot}}"
REMOTE_DIR="${REMOTE_APP_DIR:-apps/tvtvme}"
LOCAL_PORT="${TURBO_REMOTE_CACHE_LOCAL_PORT:-2999}"
REMOTE_PORT="${TURBO_REMOTE_CACHE_PORT:-2999}"
TURBO_CACHE_COMPOSE="${TURBO_CACHE_COMPOSE:-$ROOT/infra/docker-compose.turbo-cache.yml}"
TURBO_CACHE_ENV="${TURBO_CACHE_ENV:-$ROOT/infra/turbo-cache.env}"
TUNNEL_PID_FILE="${TUNNEL_PID_FILE:-$ROOT/.turbo/remote-cache-tunnel.pid}"

die() {
  echo "turbo-remote-cache: $*" >&2
  exit 1
}

ensure_turbo_dir() {
  mkdir -p "$ROOT/.turbo"
}

read_env_file_value() {
  local file="$1" key="$2"
  [[ -f "$file" ]] || return 1
  python3 - "$file" "$key" <<'PY'
import pathlib
import sys

path = pathlib.Path(sys.argv[1])
key = sys.argv[2]
for raw in path.read_text(encoding="utf-8").splitlines():
    line = raw.strip()
    if not line or line.startswith("#") or "=" not in line:
        continue
    name, _, value = line.partition("=")
    if name.strip() != key:
        continue
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        value = value[1:-1]
    print(value, end="")
    break
PY
}

load_local_turbo_env() {
  export TURBO_TEAM="${TURBO_TEAM:-tvtvme}"
  export TURBO_API="${TURBO_API:-http://127.0.0.1:${LOCAL_PORT}}"

  local file
  for file in "$ROOT/.env.local" "$ROOT/apps/web/.env.local" "$ROOT/.env.prod"; do
    [[ -f "$file" ]] || continue
    if [[ -z "${TURBO_TOKEN:-}" ]]; then
      TURBO_TOKEN="$(read_env_file_value "$file" TURBO_TOKEN || true)"
      if [[ -n "${TURBO_TOKEN:-}" ]]; then
        export TURBO_TOKEN
      fi
    fi
    if [[ -z "${TURBO_TEAM:-}" || "$TURBO_TEAM" == "tvtvme" ]]; then
      local team
      team="$(read_env_file_value "$file" TURBO_TEAM || true)"
      if [[ -n "$team" ]]; then
        export TURBO_TEAM="$team"
      fi
    fi
    local api
    api="$(read_env_file_value "$file" TURBO_API || true)"
    if [[ -n "$api" ]]; then
      export TURBO_API="$api"
    fi
    local ssh_host
    ssh_host="$(read_env_file_value "$file" TURBO_REMOTE_SSH_HOST || true)"
    if [[ -n "$ssh_host" ]]; then
      SSH_HOST="$ssh_host"
    fi
  done

  if [[ -z "${TURBO_TOKEN:-}" ]]; then
    TURBO_TOKEN="$(read_env_file_value "$TURBO_CACHE_ENV" TURBO_REMOTE_CACHE_TOKEN || true)"
    if [[ -n "${TURBO_TOKEN:-}" ]]; then
      export TURBO_TOKEN
    fi
  fi
}

local_api_needs_tunnel() {
  [[ "${TURBO_API:-}" == *127.0.0.1* || "${TURBO_API:-}" == *localhost* ]]
}

port_listening() {
  local port="$1"
  if command -v nc >/dev/null 2>&1; then
    nc -z 127.0.0.1 "$port" >/dev/null 2>&1
    return
  fi
  python3 - "$port" <<'PY'
import socket
import sys

port = int(sys.argv[1])
sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
sock.settimeout(0.3)
try:
    sock.connect(("127.0.0.1", port))
except OSError:
    raise SystemExit(1)
finally:
    sock.close()
PY
}

tunnel_running() {
  [[ -f "$TUNNEL_PID_FILE" ]] || return 1
  local pid
  pid="$(cat "$TUNNEL_PID_FILE" 2>/dev/null || true)"
  [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null
}

tunnel_start() {
  local ssh_target="${TURBO_REMOTE_SSH_HOST:-$SSH_HOST}"
  ensure_turbo_dir
  if port_listening "$LOCAL_PORT"; then
    return 0
  fi
  if tunnel_running; then
    return 0
  fi
  echo "turbo-remote-cache: opening SSH tunnel ${ssh_target}:127.0.0.1:${REMOTE_PORT} -> 127.0.0.1:${LOCAL_PORT}"
  ssh -f -N \
    -o ExitOnForwardFailure=yes \
    -o ServerAliveInterval=30 \
    -o ServerAliveCountMax=3 \
    -L "127.0.0.1:${LOCAL_PORT}:127.0.0.1:${REMOTE_PORT}" \
    "$ssh_target"
  sleep 0.3
  port_listening "$LOCAL_PORT" || die "SSH tunnel did not bind 127.0.0.1:${LOCAL_PORT}"
}

tunnel_stop() {
  if ! [[ -f "$TUNNEL_PID_FILE" ]]; then
    return 0
  fi
  local pid
  pid="$(cat "$TUNNEL_PID_FILE" 2>/dev/null || true)"
  [[ -n "$pid" ]] && kill "$pid" 2>/dev/null || true
  rm -f "$TUNNEL_PID_FILE"
}

random_cache_token() {
  openssl rand -base64 32 | tr -d '/+=\n' | cut -c1-32
}

ensure_remote_env_file() {
  if [[ -f "$TURBO_CACHE_ENV" ]]; then
    return 0
  fi
  mkdir -p "$(dirname "$TURBO_CACHE_ENV")"
  local token
  token="$(random_cache_token)"
  umask 077
  cat >"$TURBO_CACHE_ENV" <<EOF
# Managed by scripts/turbo-remote-cache.sh — keep in sync with local TURBO_TOKEN
TURBO_REMOTE_CACHE_TOKEN=$token
TURBO_REMOTE_CACHE_PORT=${REMOTE_PORT}
EOF
  echo "turbo-remote-cache: wrote new token to $TURBO_CACHE_ENV"
  echo "turbo-remote-cache: add TURBO_TOKEN=$token to your workstation .env.local" >&2
}

docker_cmd() {
  if docker info >/dev/null 2>&1; then
    docker "$@"
    return
  fi
  sudo docker "$@"
}

remote_up() {
  command -v docker >/dev/null 2>&1 || die "docker is required on the VPS"
  [[ -f "$TURBO_CACHE_COMPOSE" ]] || die "missing compose file: $TURBO_CACHE_COMPOSE"
  ensure_remote_env_file
  # shellcheck disable=SC1090
  set -a
  source "$TURBO_CACHE_ENV"
  set +a
  docker_cmd compose --project-directory "$ROOT" \
    --env-file "$TURBO_CACHE_ENV" \
    -p tvtvme-turbo-cache \
    -f "$TURBO_CACHE_COMPOSE" \
    up -d
  # Named volumes start as root:root. The cache process is uid 1001 and
  # returns 412 EACCES on PUT until /cache is writable.
  docker_cmd exec -u root tvtvme-turbo-cache chown app:app /cache || true
  docker_cmd compose --project-directory "$ROOT" \
    --env-file "$TURBO_CACHE_ENV" \
    -p tvtvme-turbo-cache \
    -f "$TURBO_CACHE_COMPOSE" \
    ps
}

remote_status() {
  if ! docker_cmd ps --filter name=^/tvtvme-turbo-cache$ --format '{{.Names}} {{.Status}}' 2>/dev/null | grep -q tvtvme-turbo-cache; then
    echo "turbo-remote-cache: container not running"
    return 1
  fi
  docker_cmd ps --filter name=^/tvtvme-turbo-cache$ --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
  local port="${TURBO_REMOTE_CACHE_PORT:-2999}"
  if wget -qO- --timeout=3 "http://127.0.0.1:${port}/v8/artifacts/status" 2>/dev/null | grep -qi enabled; then
    echo "turbo-remote-cache: API healthy on 127.0.0.1:${port}"
    return 0
  fi
  echo "turbo-remote-cache: API not reachable on 127.0.0.1:${port}" >&2
  return 1
}

remote_ensure_ssh() {
  ssh "$SSH_HOST" "mkdir -p \"\$HOME/${REMOTE_DIR}/infra\" \"\$HOME/${REMOTE_DIR}/scripts\""
  rsync -avz \
    "$ROOT/infra/docker-compose.turbo-cache.yml" \
    "$ROOT/infra/turbo-cache.env.example" \
    "${SSH_HOST}:~/${REMOTE_DIR}/infra/"
  rsync -avz \
    "$ROOT/scripts/turbo-remote-cache.sh" \
    "${SSH_HOST}:~/${REMOTE_DIR}/scripts/"
  ssh "$SSH_HOST" "chmod +x \"\$HOME/${REMOTE_DIR}/scripts/turbo-remote-cache.sh\""
  ssh "$SSH_HOST" "TVTVME_ROOT=\"\$HOME/${REMOTE_DIR}\" \"\$HOME/${REMOTE_DIR}/scripts/turbo-remote-cache.sh\" remote-up"
  remote_status_ssh || true
}

remote_status_ssh() {
  ssh "$SSH_HOST" "TVTVME_ROOT=\"\$HOME/${REMOTE_DIR}\" \"\$HOME/${REMOTE_DIR}/scripts/turbo-remote-cache.sh\" remote-status"
}

write_env() {
  local dest="${1:-}"
  [[ -n "$dest" ]] || die "usage: $0 write-env <file>"
  load_local_turbo_env
  if [[ -n "${TURBO_TOKEN:-}" ]] && local_api_needs_tunnel; then
    tunnel_start
  fi
  umask 077
  {
    printf 'TURBO_TOKEN=%q\n' "${TURBO_TOKEN:-}"
    printf 'TURBO_TEAM=%q\n' "${TURBO_TEAM:-tvtvme}"
    printf 'TURBO_API=%q\n' "${TURBO_API:-}"
  } >"$dest"
  if [[ -n "${TURBO_TOKEN:-}" ]]; then
    echo "turbo remote cache: ready at ${TURBO_API}"
  else
    echo "turbo remote cache: no token, docker build will stay local"
  fi
}

run_turbo() {
  local turbo_cmd=()
  if [[ -x "$ROOT/node_modules/.bin/turbo" ]]; then
    turbo_cmd=("$ROOT/node_modules/.bin/turbo")
  elif command -v turbo >/dev/null 2>&1; then
    turbo_cmd=(turbo)
  elif command -v bunx >/dev/null 2>&1; then
    turbo_cmd=(bunx turbo)
  else
    die "turbo not found (run bun install at the repo root)"
  fi

  ensure_turbo_dir
  load_local_turbo_env
  if [[ -n "${TURBO_TOKEN:-}" ]] && local_api_needs_tunnel; then
    tunnel_start
  fi
  "${turbo_cmd[@]}" "$@"
}

usage() {
  cat <<EOF
usage: $0 remote-ensure | remote-up | remote-status | tunnel-start | tunnel-stop | write-env <file> | run <turbo args...>

  remote-ensure   Sync compose to SSH_HOST and start the cache container on the VPS
  remote-up       Start cache on this machine (VPS)
  remote-status   Health check on this machine (VPS)
  tunnel-start    SSH -L local port to VPS cache (dev workstation)
  write-env       Load TURBO_* , tunnel if needed, write a shell env file (mode 600)
  run             Load TURBO_* from .env.local, tunnel if needed, exec turbo
EOF
}

main() {
  local cmd="${1:-}"
  case "$cmd" in
    remote-ensure) remote_ensure_ssh ;;
    remote-up) remote_up ;;
    remote-status) remote_status ;;
    remote-status-ssh) remote_status_ssh ;;
    tunnel-start) load_local_turbo_env; tunnel_start ;;
    tunnel-stop) tunnel_stop ;;
    write-env)
      shift
      write_env "${1:-}"
      ;;
    run)
      shift
      [[ $# -gt 0 ]] || die "usage: $0 run <turbo args...>"
      run_turbo "$@"
      ;;
    "" | -h | --help) usage ;;
    *) die "unknown command: $cmd (see --help)" ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
