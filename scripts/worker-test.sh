#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
export PUBLIC_ORIGIN=http://localhost:8791
export WRANGLER_SEND_METRICS=false
cleanup() {
  if [[ -n ${server:-} ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
if curl -s --max-time 1 "$PUBLIC_ORIGIN" >/dev/null; then
  echo "Port 8791 already in use" >&2
  exit 1
fi
(
  cd services/worker
  exec node_modules/.bin/wrangler dev --local --port 8791 --persist-to "$work/state"
) >"$work/runtime.log" 2>&1 &
server=$!
for i in {1..120}; do
  if curl -fs "$PUBLIC_ORIGIN/api/v1/health/ready" >/dev/null; then
    node tests/e2e/worker.mjs
    SMOKE=1 node tests/e2e/slice.mjs
    exit 0
  fi
  kill -0 "$server" 2>/dev/null || break
  sleep .25
done
echo "Worker startup failed" >&2
tail -15 "$work/runtime.log" >&2
exit 1
