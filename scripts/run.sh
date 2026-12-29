#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:-dev}
root=$PWD
work=$(mktemp -d /tmp/kyra.XXXXXXXX)
cleanup(){
 if [[ -n ${api:-} ]]; then kill "$api" 2>/dev/null || true; wait "$api" || true; fi
 if [[ -n ${db:-} ]]; then kill "$db" 2>/dev/null || true; wait "$db" || true; fi
 if [[ -f "$work/pg/postmaster.pid" ]]; then pg_ctl -D "$work/pg" -m fast -w stop >/dev/null; fi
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
if [[ "$mode" = integration || "$mode" = dev || "$mode" = smoke ]]; then
 if ! command -v initdb >/dev/null; then export PATH="$(pg_config --bindir):$PATH"; fi
 initdb -D "$work/pg" -A trust --no-locale -E UTF8 >/dev/null
 pg_ctl -D "$work/pg" -o "-k $work -c listen_addresses='' -p 58341" -l "$work/pg.log" -w start >/dev/null
 export DATABASE_URL="host=$work port=58341 dbname=postgres sslmode=disable"
 go run ./cmd/catalog migrate
 go run ./cmd/catalog status
fi
if [[ "$mode" = integration ]]; then
 KYRA_INTEGRATION=1 go test -race -count=1 ./...
 exit
fi
if [[ "$mode" = dev || "$mode" = smoke ]]; then
 export LISTEN_ADDR=127.0.0.1:${PORT:-8080}
 export PUBLIC_ORIGIN=http://localhost:${PORT:-8080}
 go build -o "$work/api" ./cmd/kyra
 echo "KYRA — $PUBLIC_ORIGIN"
 "$work/api" &
 api=$!
 if [[ "$mode" = smoke ]]; then
  cd "$root"
  for i in {1..80}; do
   kill -0 "$api"
   if curl -fs "$PUBLIC_ORIGIN/api/v1/health/ready" >/dev/null; then break; fi
   sleep .1
  done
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
