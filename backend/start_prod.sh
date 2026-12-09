#!/usr/bin/env sh
set -eu

echo "Running PostgreSQL Alembic migrations..."
alembic upgrade head

echo "Starting ECCO FastAPI production workers..."
exec uvicorn main:app --host 0.0.0.0 --port "${PORT:-8000}" --workers "${UVICORN_WORKERS:-2}" --proxy-headers
