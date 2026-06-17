#!/usr/bin/env bash
# Admin panel on :8001
set -euo pipefail
cd "$(dirname "$0")"
export PYTHONUNBUFFERED=1
exec ./.venv/bin/uvicorn admin.app:app --host 0.0.0.0 --port 8001 --reload
