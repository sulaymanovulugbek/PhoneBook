#!/usr/bin/env bash
# Start both the public API (:8000) and the admin panel (:8001).
# Press Ctrl+C to stop both.
set -euo pipefail
cd "$(dirname "$0")"

export PYTHONUNBUFFERED=1

./.venv/bin/uvicorn main:app       --host 0.0.0.0 --port 8000 --reload &
PID_API=$!
./.venv/bin/uvicorn admin.app:app  --host 0.0.0.0 --port 8001 --reload &
PID_ADMIN=$!

trap 'kill $PID_API $PID_ADMIN 2>/dev/null || true' INT TERM
wait
