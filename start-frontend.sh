#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if (( $# )); then
  echo "Usage: ./start-frontend.sh" >&2
  exit 2
fi

if [[ ! -x frontend/node_modules/.bin/vite ]] ||
    ! cmp -s frontend/package-lock.json frontend/node_modules/.bytetech-lock.json; then
  npm --prefix frontend ci
  cp frontend/package-lock.json frontend/node_modules/.bytetech-lock.json
fi

cd frontend
exec node node_modules/vite/bin/vite.js
