#!/usr/bin/env bash
# Public directory API on :8000
set -euo pipefail
cd "$(dirname "$0")"
export PYTHONUNBUFFERED=1
exec ./.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000 --reload
