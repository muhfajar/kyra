#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Workers Builds can start with just 'npx wrangler deploy' in a clean checkout.
# Avoid recursively invoking Wrangler or installing packages with deploy secrets.
if [[ ${KYRA_WEB_BUILT:-} != 1 && ${WRANGLER_COMMAND:-} != dev ]]; then
  (
    unset CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID CF_API_TOKEN CF_ACCOUNT_ID
    export CI=1 EXPO_NO_TELEMETRY=1 EXPO_OFFLINE=1
    cd apps/client
    npx --yes pnpm@12.10.0 install --frozen-lockfile
    npx --yes pnpm@12.10.0 build
  )
fi
test -s apps/client/dist/index.html
test -s apps/client/dist/sw.js
cd services/worker
node catalog.mjs
