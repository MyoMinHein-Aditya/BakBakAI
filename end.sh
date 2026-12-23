#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

STATE_DIR="$ROOT/.bakbak-dev"
STATE_FILE="$STATE_DIR/state.env"

echo "=== BakBak.ai — Stopping Development Environment ==="

if [[ ! -f "$STATE_FILE" ]]; then
  echo "No .bakbak-dev/state.env found. Nothing started by ./start.sh to stop."
  exit 0
fi

# shellcheck disable=SC1090
source "$STATE_FILE"

stop_pid() {
  local pid="$1"
  local label="$2"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    echo "  - $label: Stopped PID $pid."
  else
    echo "  - $label: Not running."
  fi
}

stop_pid "${WEB_PID:-}" "Next.js Web/API"
stop_pid "${WORKER_PID:-}" "BullMQ Worker"

if command -v docker >/dev/null 2>&1; then
  if [[ "${STARTED_REDIS:-false}" == "true" ]]; then
    docker compose stop redis >/dev/null 2>&1 || true
    echo "  - Redis 7 (Docker): Stopped (volume preserved)."
  fi
  if [[ "${STARTED_PG:-false}" == "true" ]]; then
    docker compose stop postgres >/dev/null 2>&1 || true
    echo "  - PostgreSQL 16 (Docker): Stopped (volume preserved)."
  fi
fi

rm -f "$STATE_FILE"
echo "Shutdown complete. Logs retained in $STATE_DIR. Volumes preserved."
