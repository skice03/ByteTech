#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if [[ ! -f .env || ! -d backend/node_modules/mysql2 ]]; then
  echo "Run ./start-db.sh first." >&2
  exit 1
fi
exec node --env-file=.env backend/scripts/clear-database.js "$@"
