#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if [[ ! -f .env || ! -d backend/node_modules/mysql2 ]]; then
  echo "Run ./start-db.sh from the project first." >&2
  exit 1
fi

node --env-file=.env --input-type=module <<'JS'
import { readConfig } from './backend/src/config.js';
import { createDatabase } from './backend/src/database.js';

let db;
try {
  db = createDatabase(readConfig().database);
  await db.query('SELECT 1 FROM stock_reservations LIMIT 1');
} catch (error) {
  console.error(`Database setup check failed (${error.code ?? 'configuration'}). Run ./start-db.sh first.`);
  process.exitCode = 1;
} finally {
  await db?.end();
}
JS

if [[ ! -x frontend/node_modules/.bin/vite ]] ||
    ! cmp -s frontend/package-lock.json frontend/node_modules/.bytetech-lock.json; then
  npm --prefix frontend ci
  cp frontend/package-lock.json frontend/node_modules/.bytetech-lock.json
fi

api_pid=''
web_pid=''
cleanup() {
  if [[ -n "$api_pid" ]]; then kill "$api_pid" 2>/dev/null || true; fi
  if [[ -n "$web_pid" ]]; then kill "$web_pid" 2>/dev/null || true; fi
  if [[ -n "$api_pid" ]]; then wait "$api_pid" 2>/dev/null || true; fi
  if [[ -n "$web_pid" ]]; then wait "$web_pid" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

(cd backend && exec node --env-file=../.env src/server.js) &
api_pid=$!
(cd frontend && exec node node_modules/vite/bin/vite.js) &
web_pid=$!
echo "Open http://localhost:5173. Press Ctrl+C to stop the app."

while kill -0 "$api_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do sleep 1; done
if ! kill -0 "$api_pid" 2>/dev/null; then wait "$api_pid"; else wait "$web_pid"; fi
