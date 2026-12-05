#!/usr/bin/env bash
# Restart or reconcile tvtvme production dependencies when they drift unhealthy.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_watchdog_basename="$(basename "${BASH_SOURCE[0]}")"
if [[ -n "${TVTVME_ROOT:-}" ]]; then
  ROOT="$TVTVME_ROOT"
elif [[ "$_watchdog_basename" == "tvtvme-infra-watchdog" ]]; then
  ROOT="${HOME}/apps/tvtvme"
else
  ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
fi

GLUETUN_ENV_FILE="${GLUETUN_ENV_FILE:-$HOME/apps/gluetun/.env}"
APP_ENV_FILE="${APP_ENV_FILE:-$HOME/apps/tvtvme/.env}"
DOCKER_NETWORK="${DOCKER_NETWORK:-betterome}"

exec 9>/run/tvtvme-infra-watchdog/lock
flock -n 9 || exit 0

# shellcheck disable=SC1091
source "$ROOT/scripts/infra-health.sh"

if infra_verify_all_dependencies >/dev/null 2>&1; then
  exit 0
fi

logger -t tvtvme-infra-watchdog "production dependencies unhealthy; reconciling scrape stack"

TVTVME_ROOT="$ROOT" APP_ENV_FILE="$APP_ENV_FILE" GLUETUN_ENV_FILE="$GLUETUN_ENV_FILE" \
  "$ROOT/scripts/reconcile-prod-infra.sh" ensure || {
  logger -t tvtvme-infra-watchdog "reconcile failed; restarting gluetun"
  sudo docker restart gluetun >/dev/null 2>&1 || true
  sleep 12
  infra_ensure_gluetun_vpn || true
}

if infra_verify_all_dependencies >/dev/null 2>&1; then
  logger -t tvtvme-infra-watchdog "production dependencies recovered"
  exit 0
fi

logger -t tvtvme-infra-watchdog "production dependencies still unhealthy after reconcile"
exit 1
