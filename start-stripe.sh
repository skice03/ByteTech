#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if ! command -v stripe >/dev/null; then
  echo "Install the Stripe CLI first. See README.md." >&2
  exit 1
fi
if [[ ! -f .env ]]; then
  echo "Run ./start-db.sh to create .env first." >&2
  exit 1
fi

exec node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';

const config = parseEnv(readFileSync('.env', 'utf8'));
const key = process.env.STRIPE_SECRET_KEY ?? config.STRIPE_SECRET_KEY;
const port = Number(process.env.PORT ?? config.PORT ?? 3000);
if (!key?.startsWith('sk_test_') || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Set a Stripe sandbox secret key and a valid API port in .env.');
  process.exit(1);
}
const result = spawnSync('stripe', [
  'listen', '--events', 'checkout.session.completed,checkout.session.expired',
  '--events-from', '@self', '--forward-to', `http://localhost:${port}/api/v1/webhooks/stripe`
], { env: { ...process.env, STRIPE_API_KEY: key }, stdio: 'inherit' });
if (result.error) {
  console.error('Could not start the Stripe CLI.');
  process.exit(1);
}
process.exitCode = result.status ?? 1;
JS
