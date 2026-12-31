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

## Automatic deployment from GitHub

On each push to `main`, [KYRA Undercover](../.github/workflows/checks.yml) calls the [Cloudflare deployment workflow](../.github/workflows/deploy-cloudflare.yml) after the verification job succeeds. Pull requests, tags and other branches run checks only. Deployments run one at a time. The job checks the current tip of `main` before publishing and skips superseded commits.

Before the first push, confirm that the Worker name `kyra` is available or belongs to this project in the target Cloudflare account. Set up the account's `workers.dev` subdomain in Workers & Pages if needed. Add these two **repository secrets** under [Settings → Secrets and variables → Actions](https://github.com/muhfajar/kyra/settings/secrets/actions).

| Secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | In Cloudflare, open Account API tokens, create a token with the **Edit Cloudflare Workers** template and scope it to the deployment account. Copy the generated token value. See [Cloudflare's GitHub Actions instructions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/). |
| `CLOUDFLARE_ACCOUNT_ID` | Copy the [account ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/) for that same account from Workers & Pages. The zone ID is a different identifier. |

The deployment job checks that both names are available before installing dependencies. Only the Wrangler publish step receives their values. Keep them out of the Expo client and Worker runtime. If either is missing, open the repository secrets link above, add each missing entry under **Actions → Secrets → New repository secret**, then rerun the failed job for the current `main` commit. Variables, Codespaces secrets and Dependabot secrets do not populate these inputs.

GitHub Actions deploys to `kyra.weeknd-dev.workers.dev`. The [verification script](../scripts/verify-worker.mjs) requires the exact Cloudflare Access login redirect for unauthenticated requests to the homepage, service worker and both health endpoints. This checks protection only. For authenticated checks, create a [service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) with a Service Auth policy scoped to this Access application. Save both `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` as GitHub Actions secrets. The runner then also compares the deployed HTML and service worker with the export and checks both health responses. A partial token configuration fails the job.

### Second account

Cloudflare Workers Builds deploys `main` to `kyra.muhfajar.workers.dev` independently. Use the repository root, leave the build command empty and set the deploy command to `npx wrangler deploy`. The root configuration invokes [the build script](../scripts/build-worker.sh). Each account owns its own rooms and sessions.

Enable [Cloudflare Access for the production workers.dev route](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) in **each** account. Verify each hostname separately in a signed-out browser, then sign in to check the application and API. GitHub's verification covers only the first account.

## Deploy from a workstation

Authenticate Wrangler with the Cloudflare account that should own KYRA. Check the account and the Worker name before publishing. The default name is `kyra`. Change `name` in [wrangler.jsonc](../wrangler.jsonc) if another app already uses that name.

```sh
(cd services/worker && pnpm exec wrangler login && pnpm exec wrangler whoami)
make worker-deploy
```

Wrangler uploads the client assets and the Worker together and applies the initial SQLite-backed Durable Object migration. Keep the migration history when making future changes. Use the HTTPS URL Wrangler prints or attach a custom domain in Workers & Pages. No separate Pages project, database provisioning, Redis URL, session secret, or public API URL is required. The `GAME` and `ASSETS` bindings are declared in the configuration. Authentication belongs to the deploying environment only.

After signing in, check `/api/v1/health/live` and `/api/v1/health/ready` on the deployed host for HTTP 200 and `{"status":"ok"}`. Verify a private game with six isolated sessions, reload one participant and try Pass & Play in airplane mode after the service worker activates. Keep existing Go rooms on their original origin until they drain. Cloudflare and Go have independent sessions and room directories. A hostname change also creates a separate browser storage origin for local history.

## State and privacy

- One named Durable Object coordinates all rooms for this deployment. Synchronous transactions commit membership, room state, code mappings and action receipts together. The shared TypeScript reducer runs on the server and the server chooses every deal. The catalog build reads the existing category JSON files and validates their lock file.
- Cookies are Secure, HttpOnly and SameSite Strict. The store contains session digests. Sessions have an absolute 24-hour deadline. Rooms expire after 30 minutes without a committed change or at the earliest participant deadline. Requests check deadlines even if an [alarm](https://developers.cloudflare.com/durable-objects/api/alarms/) runs late. Alarms delete expired data and elect a connected host after a minute of absence.
- [Hibernating WebSockets](https://developers.cloudflare.com/durable-objects/api/state/) carry room and session references. Public snapshots and the individual player's private snapshot are serialized separately. Votes and other players' private cards stay server-side. Avoid recording request headers, bodies or frames in external logs.
- **Retention boundary.** The live store clears secret game fields at game end and deletes expired room records. Cloudflare [SQLite point-in-time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) can retain earlier data for up to 30 days. The 24-hour session limit controls application access. It cannot guarantee physical erasure of backup history in 24 hours.
- The single object keeps cross-room membership atomic and has [per-object capacity limits](https://developers.cloudflare.com/durable-objects/platform/limits/). Load-test before opening high-volume traffic. The Go and Redis M5 soak and telemetry cover that deployment only. Use Cloudflare metrics to monitor Worker failures, Durable Object latency and usage.

The existing Docker and DigitalOcean targets continue to use the Go server and Redis. DigitalOcean publishing remains manual through **Actions → Publish KYRA to DigitalOcean → Run workflow**.
