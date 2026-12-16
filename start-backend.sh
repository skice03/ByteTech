#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if (( $# )); then
  echo "Usage: ./start-backend.sh" >&2
  exit 2
fi

if [[ ! -f .env || ! -d backend/node_modules/mysql2 ]] ||
    ! cmp -s backend/package-lock.json backend/node_modules/.bytetech-lock.json; then
  echo "Run ./start-db.sh first to prepare MySQL and backend dependencies." >&2
  exit 1
fi

cd backend
exec node --env-file=../.env src/server.js
