# KYRA on Cloudflare Workers

The Cloudflare deployment has one origin. The Worker routes `/api/*` to the v1 API and serves the exported Expo client through [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/). WebSockets use the same hostname and the `kyra.v1` subprotocol. The installed PWA can play Pass & Play offline after the initial shell download.

## Local setup

Use Node from `.node-version`, pnpm 12.10.0, Make and Bash. Run these commands at the repository root.

```sh
make worker-setup
make worker-dev
```

Open http://localhost:8787. Use separate browser profiles or devices for independent seats. Tabs in one profile share a session. Restart the development command after changing the Expo client or catalog so both bundles rebuild. Local Wrangler state stays in the ignored `.wrangler/` directory.

## Verify

```sh
cd apps/client && pnpm exec playwright install chromium && cd ../..
make worker-test
```

The test target rebuilds the web app, verifies both catalog packs, type-checks the Worker and runs a Wrangler deployment dry run. It starts an isolated runtime on port 8791, checks private views, idempotency, origin rejection, reconnect, host transfer, one-minute host election, Mr. White and offline reload. Six isolated browser contexts then complete a randomly dealt online game. The temporary test store is removed on exit. Use `make worker-check` for the build and dry run alone.

## Deploy

Authenticate Wrangler with the Cloudflare account that should own KYRA. Check the account and the Worker name before publishing. The default name is `kyra`. Change `name` in [wrangler.jsonc](../services/worker/wrangler.jsonc) if another app already uses that name.

```sh
(cd services/worker && pnpm exec wrangler login && pnpm exec wrangler whoami)
make worker-deploy
```

Wrangler uploads the client assets and the Worker together and applies the initial SQLite-backed Durable Object migration. Keep the migration history when making future changes. Use the HTTPS URL Wrangler prints or attach a custom domain in Workers & Pages. No separate Pages project, database provisioning, Redis URL, session secret, or public API URL is required. The `GAME` and `ASSETS` bindings are declared in the configuration. Authentication belongs to the deploying environment only.

Check `/api/v1/health/live` and `/api/v1/health/ready` on the deployed host for HTTP 200 and `{"status":"ok"}`. Verify a private game with six isolated sessions, reload one participant and try Pass & Play in airplane mode after the service worker activates. Keep existing Go rooms on their original origin until they drain. Cloudflare and Go have independent sessions and room directories. A hostname change also creates a separate browser storage origin for local history.

## State and privacy

- One named Durable Object coordinates all rooms for this deployment. Synchronous transactions commit membership, room state, code mappings and action receipts together. The shared TypeScript reducer runs on the server and the server chooses every deal. The catalog build reads the existing category JSON files and validates their lock file.
- Cookies are Secure, HttpOnly and SameSite Strict. The store contains session digests. Sessions have an absolute 24-hour deadline. Rooms expire after 30 minutes without a committed change or at the earliest participant deadline. Requests check deadlines even if an [alarm](https://developers.cloudflare.com/durable-objects/api/alarms/) runs late. Alarms delete expired data and elect a connected host after a minute of absence.
- [Hibernating WebSockets](https://developers.cloudflare.com/durable-objects/api/state/) carry room and session references. Public snapshots and the individual player's private snapshot are serialized separately. Votes and other players' private cards stay server-side. Avoid recording request headers, bodies or frames in external logs.
- **Retention boundary.** The live store clears secret game fields at game end and deletes expired room records. Cloudflare [SQLite point-in-time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) can retain earlier data for up to 30 days. The 24-hour session limit controls application access. It cannot guarantee physical erasure of backup history in 24 hours.
- The single object keeps cross-room membership atomic and has [per-object capacity limits](https://developers.cloudflare.com/durable-objects/platform/limits/). Load-test before opening high-volume traffic. The Go and Redis M5 soak and telemetry cover that deployment only. Use Cloudflare metrics to monitor Worker failures, Durable Object latency and usage.

The existing Docker and DigitalOcean targets continue to use the Go server and Redis. The Cloudflare checks in GitHub Actions run locally on the runner and never deploy.
