#!/bin/sh
# Run turbo inside a Docker build with the VPS remote cache when a token is mounted.
# Secret: --mount=type=secret,id=TURBO_TOKEN,required=false
# The token is never printed. Loopback cache URLs are rewritten to host.docker.internal
# unless the build runs with --network=host (TURBO_DOCKER_NETWORK=host).
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

token=""
if [ -f /run/secrets/TURBO_TOKEN ]; then
  token=$(cat /run/secrets/TURBO_TOKEN)
fi

team="${TURBO_TEAM:-tvtvme}"
api="${TURBO_API:-}"

if [ -n "$token" ] && [ -n "$api" ]; then
  if [ "${TURBO_DOCKER_NETWORK:-}" != "host" ]; then
    api=$(printf '%s\n' "$api" | sed 's/127.0.0.1/host.docker.internal/g; s/localhost/host.docker.internal/g')
  fi
  export TURBO_TOKEN="$token"
  export TURBO_TEAM="$team"
  export TURBO_API="$api"
  echo "[build] turbo remote cache on (${TURBO_API})"
else
  unset TURBO_TOKEN || true
  unset TURBO_API || true
  echo "[build] turbo remote cache off"
fi

summarize=1
for arg in "$@"; do
  case "$arg" in
    --dry-run | --dry-run=*) summarize=0 ;;
  esac
done

if [ "$summarize" -eq 1 ]; then
  set -- "$@" --env-mode=loose --summarize
else
  set -- "$@" --env-mode=loose
fi

bunx turbo "$@"

if [ "$summarize" -eq 0 ]; then
  exit 0
fi

bun -e '
const fs = require("fs");
const path = require("path");
const dir = ".turbo/runs";
if (!fs.existsSync(dir)) process.exit(0);
const files = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
const last = files[files.length - 1];
if (!last) process.exit(0);
const summary = JSON.parse(fs.readFileSync(path.join(dir, last), "utf8"));
for (const task of summary.tasks || []) {
  const cache = task.cache || {};
  const state = cache.status || "unknown";
  const id = task.taskId || task.task || "task";
  console.log(`[build] ${id} cache=${state} remote=${cache.remote === true} local=${cache.local === true}`);
}
' || echo "[build] turbo summary unreadable"
