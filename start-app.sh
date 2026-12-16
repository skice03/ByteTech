#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

usage() { echo "Usage: ./start-app.sh [--seed] [--stripe]"; }
seed=false
with_stripe=false
for option in "$@"; do
  case "$option" in
    --seed) seed=true ;;
    --stripe) with_stripe=true ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

if [[ "$seed" == true ]]; then
  ./start-db.sh --seed
else
  ./start-db.sh
fi

if [[ "$with_stripe" == true ]]; then
  signing_secret=$(./start-stripe.sh --print-secret)
  if [[ ! "$signing_secret" =~ ^whsec_[^[:space:][:cntrl:]]+$ ]]; then
    echo "Stripe CLI did not return a webhook signing secret. Check your sandbox key." >&2
    exit 1
  fi
fi

# MySQL is a persistent service. Only stop the processes launched for this app session.
pids=()
cleanup() {
  if (( ${#pids[@]} )); then
    kill "${pids[@]}" 2>/dev/null || true
    wait || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ "$with_stripe" == true ]]; then
  STRIPE_WEBHOOK_SECRET="$signing_secret" ./start-backend.sh &
else
  ./start-backend.sh &
fi
pids+=("$!")
./start-frontend.sh &
pids+=("$!")
if [[ "$with_stripe" == true ]]; then
  ./start-stripe.sh &
  pids+=("$!")
fi
echo "Starting ByteTech at http://localhost:5173. Press Ctrl+C to stop."

# macOS ships Bash 3, which lacks wait -n. Propagate the first service exit.
while true; do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      wait "$pid"
      exit 0
    fi
  done
  sleep 1
done
