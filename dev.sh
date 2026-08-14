#!/bin/bash
# Start local dev environment
# Usage: ./dev.sh

MONGO_DATA=/tmp/mongodb-dev
MONGO_PID_FILE=/tmp/mongodb-dev/mongod.lock

# Start MongoDB if not already running
if ! mongosh --quiet --eval "db.adminCommand({ping:1})" &>/dev/null; then
  echo "[mongo] Starting MongoDB..."
  mkdir -p "$MONGO_DATA"
  mongod --dbpath "$MONGO_DATA" --port 27017 &
  sleep 2
  echo "[mongo] Ready"
else
  echo "[mongo] Already running"
fi

# Start backend in background
echo "[backend] Starting on :5001..."
(cd "$(dirname "$0")/backend" && npm run dev) &
BACKEND_PID=$!

# Wait for backend to be ready
until curl -sf http://localhost:5001/health/live &>/dev/null; do sleep 1; done
echo "[backend] Ready"

# Start frontend
echo "[frontend] Starting on :8080..."
echo ""
echo "  Open http://localhost:8080"
echo ""
echo "  Ctrl+C to stop all"
echo ""

trap "kill $BACKEND_PID 2>/dev/null; echo; echo 'Stopped'" EXIT INT TERM
npm run dev
