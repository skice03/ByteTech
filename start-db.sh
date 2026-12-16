#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

mode=${1:-}
if [[ $# -gt 1 || ( -n "$mode" && "$mode" != --server-only && "$mode" != --seed ) ]]; then
  echo "Usage: ./start-db.sh [--server-only | --seed]" >&2
  exit 2
fi

if [[ ! -e .env ]]; then
  node --input-type=module <<'JS'
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const example = readFileSync('.env.example', 'utf8');
const password = randomBytes(24).toString('base64url') + 'aA1!';
try {
  writeFileSync('.env', example.replace(/^DB_PASSWORD=$/m, 'DB_PASSWORD=' + password), { flag: 'wx', mode: 0o600 });
  console.log('Created private .env with a new MySQL app password. For an existing MySQL account, set its password in .env.');
} catch (error) { if (error.code !== 'EEXIST') throw error; }
JS
fi

db_host=$(node --env-file=.env -p 'process.env.DB_HOST || "127.0.0.1"')
db_port=$(node --env-file=.env -p 'process.env.DB_PORT || "3306"')
db_socket=$(node --env-file=.env -p 'process.env.DB_SOCKET || ""')
connection=(--protocol=TCP --host="$db_host" --port="$db_port")
if [[ -n "$db_socket" ]]; then
  connection=(--protocol=SOCKET --socket="$db_socket")
fi

mysql_running() {
  mysqladmin "${mysqladmin_options[@]}" "${connection[@]}" --connect-timeout=2 ping >/dev/null 2>&1
}

if ! command -v mysqladmin >/dev/null; then
  echo "Install the MySQL client tools and put mysqladmin on your PATH." >&2
  exit 1
fi

# MySQL 8.4 client tools accept --no-login-paths; 8.0 tools reject it as an unknown option.
mysqladmin_options=(--no-defaults)
if mysqladmin --no-defaults --help 2>/dev/null | grep -q -- '--no-login-paths'; then
  mysqladmin_options+=(--no-login-paths)
fi

if ! mysql_running; then
  config=$(node --env-file=.env -p 'process.env.BYTETECH_MYSQL_DEFAULTS_FILE || ""')
  private_dir="$HOME/Library/Application Support/ByteTech"
  if [[ -z "$config" && "$db_socket" == "$private_dir/mysql.sock" ]]; then
    config="$private_dir/my.cnf"
  fi

  if [[ -n "$config" && -r "$config" && -n "$db_socket" ]]; then
    mysqld --defaults-file="$config" --daemonize
  elif [[ -z "$config" && -z "$db_socket" && "$db_port" == 3306 ]] &&
      [[ "$db_host" == 127.0.0.1 || "$db_host" == localhost || "$db_host" == ::1 ]] &&
      command -v brew >/dev/null; then
    mysql_formula=$(brew list --formula | awk '/^mysql(@8[.]4)?$/ { print; exit }')
    if [[ -z "$mysql_formula" ]]; then
      echo "Start your MySQL 8.4+ service and run this script again." >&2
      exit 1
    fi
    brew services start "$mysql_formula"
  else
    echo "Start the MySQL instance configured in .env and run this script again." >&2
    exit 1
  fi

  for ((attempt=0; attempt<20; attempt++)); do
    if mysql_running; then break; fi
    sleep 1
  done
  if ! mysql_running; then
    echo "MySQL did not become reachable with the connection settings in .env." >&2
    exit 1
  fi
fi

echo "MySQL is running."
if [[ "$mode" == --server-only ]]; then exit 0; fi

if [[ ! -d backend/node_modules/mysql2 ]] ||
    ! cmp -s backend/package-lock.json backend/node_modules/.bytetech-lock.json; then
  npm --prefix backend ci
  cp backend/package-lock.json backend/node_modules/.bytetech-lock.json
fi
npm --prefix backend run db:setup
if [[ "$mode" == --seed ]]; then npm --prefix backend run db:seed; fi
