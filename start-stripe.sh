#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if [[ $# -gt 1 || ( $# -eq 1 && "$1" != --print-secret ) ]]; then
  echo "Usage: ./start-stripe.sh [--print-secret]" >&2
  exit 2
fi
if ! command -v stripe >/dev/null; then
  echo "Install the Stripe CLI to use sandbox payments. See README.md." >&2
  exit 1
fi
if [[ ! -f .env ]]; then
  echo "Run ./start-app.sh first to create .env." >&2
  exit 1
fi

STRIPE_API_KEY=$(node --env-file=.env -p 'process.env.STRIPE_SECRET_KEY || ""')
if [[ "$STRIPE_API_KEY" != sk_test_?* ]]; then
  echo "Set STRIPE_SECRET_KEY to your Stripe sandbox secret key in .env." >&2
  exit 1
fi
port=$(node --env-file=.env -p 'Number(process.env.PORT ?? 3000)')
if [[ ! "$port" =~ ^[0-9]{1,5}$ ]] || (( port < 1 || port > 65535 )); then
  echo "Set PORT to a valid API port in .env." >&2
  exit 1
fi

export STRIPE_API_KEY
exec stripe listen --events checkout.session.completed,checkout.session.expired \
  --events-from @self --forward-to "http://localhost:${port}/api/v1/webhooks/stripe" "$@"
