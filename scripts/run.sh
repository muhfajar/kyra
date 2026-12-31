#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:-dev}
root=$PWD
work=$(mktemp -d /tmp/kyra.XXXXXXXX)
cleanup(){
 if [[ -n ${api:-} ]]; then kill "$api" 2>/dev/null || true; wait "$api" || true; fi
 if [[ -n ${db:-} ]]; then kill "$db" 2>/dev/null || true; wait "$db" || true; fi
 rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
redis-server --bind 127.0.0.1 --port 0 --unixsocket "$work/db.sock" --unixsocketperm 700 --save "" --appendonly no --dir "$work" >"$work/redis.log" &
db=$!
export REDIS_URL="unix://$work/db.sock"
export SESSION_DIGEST_KEY="$(openssl rand -hex 32)"
export WEB_DIR="$root/apps/client/dist"
for i in {1..100}; do [[ -S "$work/db.sock" ]] && break; sleep .05; done
test -S "$work/db.sock"
cd services/api
if [[ "$mode" = soak || "$mode" = soak-smoke ]]; then
 out="$root/.local/$mode"
 mkdir -p "$out"
 export KYRA_SOAK_DIR="$out" KYRA_SOAK_SOCKET="$work/db.sock" KYRA_SOAK_MODE="$mode"
 export KYRA_SOAK_REVISION="$(git rev-parse HEAD)"
 if [[ -n ${SOAK_BASELINE:-} && $SOAK_BASELINE != /* ]]; then
  export SOAK_BASELINE="$root/$SOAK_BASELINE"
 fi
 echo "Synthetic $mode evidence: $out"
 touch "$work/started"
 rc=0
 go test -timeout 5h -count=1 -v -run '^TestRoomSoak$' ./internal/server || rc=$?
 if [[ "$out/summary.json" -nt "$work/started" && -f "$out/trend.jsonl" ]]; then
  python3 "$root/scripts/soak_report.py" "$out" > "$out/report.md"
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
   cat "$out/report.md" >> "$GITHUB_STEP_SUMMARY"
  fi
 fi
 exit "$rc"
fi
if [[ "$mode" = integration ]]; then
 KYRA_INTEGRATION=1 go test -race -count=1 ./...
 exit
fi
if [[ "$mode" = dev || "$mode" = smoke || "$mode" = load ]]; then
 export LISTEN_ADDR=127.0.0.1:${PORT:-8080}
 export PUBLIC_ORIGIN=http://localhost:${PORT:-8080}
 go build -o "$work/api" ./cmd/kyra
 echo "KYRA — $PUBLIC_ORIGIN"
 "$work/api" &
 api=$!
 if [[ "$mode" = smoke || "$mode" = load ]]; then
  cd "$root"
  for i in {1..80}; do
   kill -0 "$api"
   if curl -fs "$PUBLIC_ORIGIN/api/v1/health/ready" >/dev/null; then break; fi
   sleep .1
  done
  if [[ "$mode" = load ]]; then
   cd services/api
   KYRA_LOCAL_LOAD=1 go test -v -count=1 -run "^TestLocalLoad$" ./internal/server
   exit
  fi
  SMOKE=1 node tests/e2e/slice.mjs
  exit
 fi
 wait "$api"
 exit
fi
export LISTEN_ADDR=127.0.0.1:${PORT:-18443}
export PUBLIC_ORIGIN=https://127.0.0.1:${PORT:-18443}
export TLS_KEY="$work/key.pem" TLS_CERT="$work/cert.pem"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TLS_KEY" -out "$TLS_CERT" -subj /CN=localhost -days 1 2>/dev/null
go test -c -o "$work/test-api" ./internal/server
export KYRA_SLICE=1 SERVER_LOG="$work/api.log"
"$work/test-api" -test.run '^TestSliceServer$' >"$SERVER_LOG" 2>&1 &
api=$!
for i in {1..80}; do
 kill -0 "$api" || { cat "$SERVER_LOG"; exit 1; }
 if curl -kfs "$PUBLIC_ORIGIN/api/v1/health/ready" >/dev/null; then break; fi
 sleep .1
done
cd "$root"
node tests/e2e/slice.mjs
