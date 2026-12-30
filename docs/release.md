# M4 · Redis-only release guide

## Operator quick start

Use Docker Compose 2.24.4 or later. The default stack is for local play. Use the same browser origin for all clients.

```sh
docker compose up --build -d --wait
docker compose ps
curl -fsS http://localhost:8080/api/v1/health/ready
curl -fsS http://localhost:9090/status
```

Open [KYRA](http://localhost:8080). The production binary serves Expo, the generated service worker and the same-origin HTTP and WebSocket API. The default stack exposes only loopback ports 8080 and 9090. Keep one active app container. Redis runs on a private network with no published port. The nonroot app image checks both bundled language packs and the exported shell before listening. Check the process at /api/v1/health/live and its Redis dependency at /api/v1/health/ready.

[Redis configuration](../ops/redis.conf) disables snapshots, append-only persistence, slow command logging and crash dumps. The command allowlist covers the KYRA key namespace. The 256 MiB limit refuses writes on exhaustion. Never enable Redis monitoring of individual commands. Do not mount a data volume or share the network with other applications. Use an isolated host with encrypted storage and swap disabled for staging. For a remote Redis endpoint, require encrypted transport and an authenticated, scoped ACL.

The local stack chooses an ephemeral digest key in Redis if SESSION_DIGEST_KEY is empty. For staging supply an independent random key with at least 32 bytes through the deployment secret store. Keep it stable across compatible app updates. Key rotation invalidates sessions. Leave secrets out of images, logs, version control and rendered Compose reports. The cookies, rooms, receipts and live secrets follow [these deadlines](storage.md). No disk database or migration job is needed.

## DigitalOcean App Platform

After [publishing KYRA](../README.md#publish-only-the-app-to-digitalocean), [deploy from DigitalOcean Container Registry](https://docs.digitalocean.com/products/app-platform/how-to/deploy-from-container-images/). Select repository `kyra` and the published commit tag. Create one web service with one instance and HTTP port `8080`. Route the entire origin including `/api/v1/` to it. Let the platform terminate TLS. Keep the operations listener disabled.

Set the following runtime variables on the service.

| Name | Setting |
|---|---|
| `PUBLIC_ORIGIN` | Exact browser origin such as `https://play.example.com`, without a trailing slash. Update it if the hostname changes. |
| `REDIS_URL` | Encrypted secret for an existing private Redis-compatible endpoint, e.g. `rediss://user:encoded-password@redis.example.com:25061/0`. Use a trusted TLS certificate and URL-encode credentials. Takes precedence over `REDIS_HOST`. |
| `REDIS_HOST` | Alternative for plain TCP on a trusted local network. Accepts a hostname or IP with an optional port, e.g. `redis:6379`. Defaults to port 6379 and database 0. Leave unset when using a managed TLS endpoint. |
| `SESSION_DIGEST_KEY` | Encrypted secret generated once with `openssl rand -hex 32`. Preserve it across deployments. |

No Redis service is provisioned by the publish workflow. Allow the app to reach the external endpoint and apply the temporary-state and logging requirements above. Use HTTP readiness path `/api/v1/health/ready` to check connectivity. The process-only check is `/api/v1/health/live`. Confirm the home page loads over HTTPS and a guest can join via WebSocket before directing players to the service.

## HTTPS and WebSockets

The optional [HTTPS overlay](../compose.tls.yaml) replaces the app port mapping with a Caddy proxy. The operations port stays local. For a local rehearsal, start without PUBLIC_ORIGIN in .env or explicitly set it to https://localhost:18444. Local Caddy uses a private CA. The automated test pins the temporary public key in an isolated browser and leaves system trust unchanged.

```sh
docker compose -f compose.yaml -f compose.tls.yaml up --build -d --wait
```

For a staging domain with DNS pointing at the host, set PUBLIC_ORIGIN to the exact HTTPS origin without a trailing slash, KYRA_HTTPS_BIND to 0.0.0.0:443 and KYRA_TLS_PORT to 443. Permit HTTPS certificate validation on that port. Configure the deployment key before starting. The certificates volume belongs to Caddy and contains no game state. All traffic uses a single origin. Forward upgrades to the same app as HTTP. Access logs are disabled. Never expose the operations or collector ports. Use a private network or SSH tunnel to inspect them.

The Go request limiter uses its TCP peer. Behind Caddy this groups users into one network bucket. Budget 180 session requests and 120 joins per minute for the shared proxy. Per identity allow 10 creates, 30 joins, 120 actions, 30 upgrade attempts per minute and three simultaneous sockets. The server ignores forwarded client addresses. Review shared-network capacity before increasing traffic. Limit rejection returns 429 and Retry-After. HTTP JSON is bounded to 4 KiB and heartbeat frames to 256 bytes.

## Monitoring and response

[Dashboard](http://localhost:9090) and [JSON](http://localhost:9090/status) refresh every minute. Data lives in app memory. The first interval after boot is partial. Durations use histogram upper bounds. HTTP counts admitted write requests including rejected commands. Frame timings cover the socket write, excluding browser render time. Alert transitions appear as structured app logs. A healthy sample clears the alert. Connect a trusted local log router to the on-call system before production.

|Indicator|Trigger|First response|
|---|---|---|
|write-errors, write-latency|Over 1% unavailable or p95 over 300 ms, sustained 5 minutes with at least 100 writes per sample|API owner checks readiness, Redis capacity and deployment time. Revert if correlated.|
|socket-latency|p95 over 1 second for 5 minutes with at least 100 frames per sample|Realtime owner checks proxy upgrades, failed writes and connection recovery.|
|redis-unavailable|Any unavailable sample|Platform owner pauses admission, checks service health and network. Redis restart destroys live rooms.|
|redis-memory|Above 75% for 10 minutes|Platform owner limits new rooms and increases capacity before exhaustion. Never evict gameplay keys.|
|cleanup-overdue|Oldest due room at least 60 seconds overdue|API owner checks the deadline sweep and Redis time. Replace the app if stalled.|
|telemetry-loss|Repeated exporter errors for 5 minutes|Observability owner checks the collector and export configuration. Gameplay continues independently.|

For a local collector use the following stack. The collector converts traces into aggregate metrics, exposes an in-memory scrape endpoint at http://localhost:9464/metrics and has no remote exporter. Combine both overlays by adding both -f arguments after the base file. Use the same file list for subsequent Compose operations.

```sh
docker compose -f compose.yaml -f compose.telemetry.yaml up --build -d --wait
```

## Qualification, rollout and rollback

1. The release engineer records the candidate commit, immutable image ID, architecture, rules v1 and [pack digests](../services/api/internal/catalog/packs.lock). Retain a previous compatible image by ID before rebuilding. Keep old hashed assets available through the prior worker cache. For a fresh install interrupted during deployment, reopen online to complete the new cache.
2. Run `make check parity integration offline native slice smoke load audit`. The short load test uses an isolated binary and Redis on loopback. It pauses socket reads during a burst. It cannot establish WAN or browser-render targets. Run the [full delivery matrix](delivery.md) separately on authorized staging.
3. Run `make release` on a host with free ports 18444 and 19090. It creates a unique disposable project for TLS, WSS, an active hidden card, app restart and Redis loss. It deletes only that project's containers and test certificate volume. Set KYRA_PREVIOUS_TAG to an existing compatible local kyra image tag to exercise rollback and return to the candidate. Never run fault injection on a shared game environment.
4. Record sanitized pass counts, recovery times, alert checks, test scope and any outstanding exceptions. The release owner signs the release decision after reviewing privacy, operations and browser checks. CI archives the revision, image ID, pack digests, synthetic load and recovery summaries for 14 days without deploying. Keep rollout on hold while required checks are outstanding.
5. Replace only the app during a compatible upgrade. The Go process drains HTTP and signals socket restart with code 1012. Watch readiness, error rate and socket recovery for at least 30 minutes. Verify a fresh online game and cached offline launch.
6. If the new build fails, the release engineer switches to the retained compatible tag while preserving Redis, origin and digest key. Use the same overlays as the running deployment. For incompatible Redis formats, stop new admissions at the edge and let rooms finish or expire before switching. Never reconstruct expired deals.

```sh
# Run before replacing the current known-good app
docker image tag "$(docker compose images -q app)" kyra:previous
# Roll back the app only when the retained version is compatible
KYRA_TAG=previous docker compose up -d --no-build --no-deps --wait app
```

## Local evidence and remaining gates

The local Linux ARM64 app image with ID prefix 916d10f69a3e passed a six-context random game and an isolated TLS rehearsal against an earlier M4 build. A switch back to the earlier image recovered in 13.5 seconds and returning to the candidate took 12.9 seconds. The original cached shell resumed with the card concealed. A stopped Redis failed readiness and restarting Redis invalidated the previous session. The private card and invitation canaries were absent from captured logs. A short loopback run measured 250 accepted writes in five 12-seat rooms with six reconnects and p95 of 5.2 ms. Stale vote retries were counted separately.

This evidence covers local Chromium and bundle exports. It does not establish the 100-room, 30-minute staging target, real mobile browser and assistive technology coverage, external pager routing or approval for public deployment. The local rollback baseline is an earlier test build. Pin an approved prior artifact in the release environment.
