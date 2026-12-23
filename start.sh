#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

STATE_DIR="$ROOT/.bakbak-dev"
STATE_FILE="$STATE_DIR/state.env"
WEB_LOG="$STATE_DIR/web.log"
WORKER_LOG="$STATE_DIR/worker.log"
POSTGRES_PORT="${POSTGRES_PORT:-5433}"
REDIS_PORT="${REDIS_PORT:-6379}"
WEB_PORT=3000
WORKER_PORT=4000

mkdir -p "$STATE_DIR"

# Load .env.local without printing secrets
if [[ -f "$ROOT/.env.local" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT/.env.local"
  set +a
fi

port_open() {
  local port="$1"
  (echo >/dev/tcp/127.0.0.1/"$port") >/dev/null 2>&1
}

wait_http() {
  local url="$1"
  local timeout="${2:-35}"
  local elapsed=0
  while (( elapsed < timeout )); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
    elapsed=$((elapsed + 1))
  done
  return 1
}

STARTED_PG=false
STARTED_REDIS=false
WEB_PID=""
WORKER_PID=""

if [[ -f "$STATE_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$STATE_FILE"
fi

DOCKER_OK=false
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  DOCKER_OK=true
fi

echo "=== BakBak.ai — Starting Development Environment ==="

if port_open "$POSTGRES_PORT"; then
  echo "PostgreSQL ($POSTGRES_PORT): Already running"
elif [[ "$DOCKER_OK" == "true" ]]; then
  echo "Starting PostgreSQL (Docker, port $POSTGRES_PORT)..."
  docker compose up -d --wait postgres
  STARTED_PG=true
else
  echo "PostgreSQL ($POSTGRES_PORT): Blocked (Docker not running)"
fi

if port_open "$REDIS_PORT"; then
  echo "Redis ($REDIS_PORT): Already running"
elif [[ "$DOCKER_OK" == "true" ]]; then
  echo "Starting Redis (Docker, port $REDIS_PORT)..."
  docker compose up -d --wait redis
  STARTED_REDIS=true
else
  echo "Redis ($REDIS_PORT): Blocked (Docker not running)"
fi

if [[ -n "$WEB_PID" ]] && kill -0 "$WEB_PID" 2>/dev/null; then
  echo "Next.js Web/API ($WEB_PORT): Already running (PID $WEB_PID)"
elif port_open "$WEB_PORT"; then
  echo "Next.js Web/API ($WEB_PORT): Port in use"
else
  echo "Starting Next.js Web/API on http://localhost:$WEB_PORT ..."
  nohup npm run dev >"$WEB_LOG" 2>&1 &
  WEB_PID=$!
  wait_http "http://localhost:$WEB_PORT/api/v1/health" 45 || true
  echo "Next.js Web/API ($WEB_PORT): Started (PID $WEB_PID)"
fi

if [[ -n "$WORKER_PID" ]] && kill -0 "$WORKER_PID" 2>/dev/null; then
  echo "BullMQ Worker ($WORKER_PORT): Already running (PID $WORKER_PID)"
elif port_open "$WORKER_PORT"; then
  echo "BullMQ Worker ($WORKER_PORT): Port in use"
else
  echo "Starting BullMQ Worker on http://localhost:$WORKER_PORT/health ..."
  nohup npx tsx src/workers/index.ts >"$WORKER_LOG" 2>&1 &
  WORKER_PID=$!
  wait_http "http://localhost:$WORKER_PORT/health" 30 || true
  echo "BullMQ Worker ($WORKER_PORT): Started (PID $WORKER_PID)"
fi

cat >"$STATE_FILE" <<EOF
STARTED_PG=$STARTED_PG
STARTED_REDIS=$STARTED_REDIS
WEB_PID=$WEB_PID
WORKER_PID=$WORKER_PID
EOF

echo "Logs: $STATE_DIR"
echo "Stop with: ./end.sh"
