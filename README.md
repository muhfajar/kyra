# KYRA · Undercover

KYRA is a bilingual social deduction party game for groups of 6–12. The shared Expo client supports online play on Cloudflare Workers with Durable Objects or Go with Redis. Pass & Play runs entirely on one device. No accounts, login, ads, purchases or subscriptions. Only the last 50 completed games stay on the device.

## Run on Cloudflare Workers

Use Node from `.node-version`, pnpm 12.10.0 and Make. From the repository root run

```sh
make worker-setup
make worker-dev
```

Open [localhost:8787](http://localhost:8787). One Worker serves the Expo PWA, REST API and WebSockets. Durable Objects manage temporary state. This target requires no Redis, Go runtime or Docker. See the [Cloudflare guide](docs/cloudflare.md) for tests, deployment and recovery retention.

Pushes to `main` automatically deploy to Cloudflare after CI passes. Configure the [two GitHub Actions secrets](docs/cloudflare.md#automatic-deployment-from-github) before the first deployment. DigitalOcean publishing stays manual.

## Run everything with Docker Compose

Use Docker Compose v2.24.4 or later. From the repository root run

```sh
docker compose up --build -d --wait
```

Open [KYRA](http://localhost:8080) and the [operations dashboard](http://localhost:9090). Use **localhost** for secure cookies. Compose builds the Expo PWA and Go API into one nonroot image and runs private, memory-only Redis. No host Node, Go, Redis installation or .env file is required.

- Choose **Pass & Play** for one device, or use separate browser profiles for 6–12 online players. Docker uses random deals and adds no fake seats.
- Each online identity lasts at most **24 hours** from creation. Activity cannot renew it. Rooms expire after **30 minutes** of inactivity or at their earliest session deadline. Pass & Play clears the current deal after 24 hours or on reload.
- **Restarting Redis erases all online games and sessions.** `docker compose restart app` keeps Redis running and clients reconnect. `docker compose down` stops the stack and discards online state. Only completed summaries and language preferences remain locally on each device.
- For a different port, set both `KYRA_PORT` and `PUBLIC_ORIGIN` in .env. The default binds to loopback. Use the [TLS and release guide](docs/release.md) to serve multiple devices from a secure origin.

## Publish only the app to DigitalOcean

The Linux AMD64 image contains the Expo web app and Go server. These commands do not run Compose, start Redis or publish a Redis image. With Docker Buildx, Make, Git and [doctl](https://docs.digitalocean.com/reference/doctl/how-to/install/) installed, use an existing [DigitalOcean Container Registry](https://docs.digitalocean.com/products/container-registry/getting-started/quickstart/#push-to-your-registry).

```sh
make app-image                              # optional local build, no login needed
doctl auth init                             # once per workstation
make publish-docr DOCR_REGISTRY=my-registry
```

Replace `my-registry` with the registry name alone. The publish target builds from the current working tree, logs Docker in with 15-minute registry credentials and pushes `registry.digitalocean.com/my-registry/kyra:<full-git-sha>`. Use a clean checkout for releases. Set `DOCR_TAG=preview-1` for a separate development tag. Reusing a tag replaces its destination.

For GitHub Actions, configure the repository variable `DOCR_REGISTRY` and secret `DIGITALOCEAN_ACCESS_TOKEN` with permission to obtain registry push credentials. Choose **Actions → Publish KYRA to DigitalOcean → Run workflow** on the desired branch. Only manual runs publish. The run summary shows the image reference.

Publishing uploads the image. To run it, follow the [App Platform settings](docs/release.md#digitalocean-app-platform) for the external Redis connection, origin and session secret.

## Edit Undercover word pairs

Online and Pass & Play share [Indonesian](services/api/internal/catalog/id/) and [English](services/api/internal/catalog/en/) word banks. Each has 300 pairs across 20 category files.

When creating a room or setting up Pass & Play, open **Word categories**. All categories start selected. Toggle individual categories or use **Clear all**, pick one or more and tap **Done**. Every pair in the selected categories has equal odds. Online guests see the host’s selection in the lobby.

1. Edit the appropriate file, such as [Indonesian meals](services/api/internal/catalog/id/meals.json) or [English sports](services/api/internal/catalog/en/sports.json). For a new category, add a file such as `sea-life.json` under either language. Use lowercase letters and hyphens. The builds discover it automatically. Add a label such as `category.sea-life` to `apps/client/src/en.json` and `apps/client/src/id.json`. Missing labels fall back to the formatted filename.
2. Store one JSON array per file, with one object per pair. Keep words unique across all files and both roles in the same language. Choose words that share several clues but differ enough for a vote. English and Indonesian categories can be edited independently.

```json
[
  {"civilian": "Siomay", "undercover": "Batagor"},
  {"civilian": "Gado-gado", "undercover": "Ketoprak"}
]
```

3. Run `make packs` from the repository root with Node installed. It validates every category, reports duplicates with file and pair numbers, and refreshes the per-file checksums. Commit the changed files and generated `packs.lock` together.
4. Run `make check parity` and rebuild with `docker compose up --build -d --wait`.

Go embeds the lists and Expo bundles them locally. No word-bank server or Redis seed is needed. A previously installed PWA gets the new pack on its next online update after older tabs close. Active deals keep their existing words.

## Play offline on one device

For the standalone web game use Node 26.8.2, pnpm 12.10.0, Python 3 and Make. Install the client dependencies once.

```sh
(cd apps/client && pnpm install --frozen-lockfile)
make pass
```

1. Open [KYRA on loopback](http://127.0.0.1:8082/) in Chrome. Wait for **One device · Ready offline**. You can now stop the server with Ctrl+C, disconnect, and reopen that same address in the same browser profile. Installation to the home screen is optional.
2. Choose **Pass & Play**, set up 6–12 seats, choose the word language and optionally enable Mr. White. Deal the cards. Hand the device to the named player on the neutral screen. Confirm, reveal and hide before passing it on.
3. Give one spoken clue per active player and tap **Clue given**. Discuss aloud. Open voting manually and pass the device for each private ballot. A tie gets one revote. If still tied, everyone stays. An eliminated Mr. White gets one private guess or can pass.
4. Replay or return home for **History**. Reloading ends an unfinished game. Completed results stay on this device, up to 50 across both modes on the same origin. Clearing site data removes results, settings and offline files.

The standalone server only serves files. Use `make dev` below to offer both modes together, or serve the export at the root of an HTTPS site with the online API. Each origin needs its own first load. See [M3 implementation and verification](docs/offline.md).

## Run the online game

Use macOS or Linux, Go 1.26.12, Node 26.8.2, pnpm 12.10.0, Redis 7 with redis-server on PATH, OpenSSL, curl, Bash and Make. The demo uses installed Google Chrome on macOS or a Playwright Chromium install. Set CHROME_BIN for another Chrome location. Run as a regular user.

```sh
make bootstrap
# Only if Chrome is unavailable
(cd apps/client && pnpm exec playwright install chromium)
make demo
```

**Play in two windows with four automatic participants**

1. In the wide window create a room. In the narrow window join with a different name and the six-character code. Four API seats join automatically. They use normal authenticated commands and show as away because they do not open sockets.
2. Start from the host window. Reveal privately, hide, then choose **Back to table** in both windows. Switching windows conceals an open card.
3. Submit one clue in each window in seat order. The four demo seats supply their own clues. Discuss aloud, then have the host choose **Open voting**.
4. Select a candidate and **Lock vote** in each eligible window. The four automated players vote too. Continue until a winner appears. With Mr. White enabled, the wide window plays White and may guess or pass after elimination.
5. Close a window after the game to stop the demo, or press Ctrl+C. Run `make demo` again for a fresh pair of windows. The test launcher uses deterministic assignments and scripted choices on loopback port 18443, with a throwaway certificate trusted only by its browser contexts. The demo only fills the first room.

**Play with random deals.** Run `make dev` and open [localhost:8080](http://localhost:8080) in separate Chrome profiles. Use localhost exactly for the local secure-cookie exception. The normal server requires six independent sessions and never auto-fills seats. Two players can receive the same role. Use `PORT=8081 make dev` if the port is taken. The client is a static Expo web export. Restart the command after client edits. Stop with Ctrl+C. Each launch uses an isolated Redis Unix socket with temporary data directories. Stopping clears the local game.

|Command|What it verifies|
|---|---|
|`make check`|Go formatting, vet, unit tests, TypeScript, Prettier, v1 schema and privacy fixtures|
|`make integration`|Disposable Redis, race detector, concurrent votes, expiry, host election, recovery, canaries and local OTLP collector|
|`make soak-smoke`|Three synthetic rooms with repeated ties, slow reads, host transfers, reconnects and cleanup checks|
|`make soak`|[M5 resilience test](docs/soak.md) with four hours of traffic, natural expiry and a resource report|
|`make slice`|Two-window games with transfer, two ties, Civilian victory, White guess after reload and scripted demo seats. Use `HEADED=1 make slice` to watch.|
|`make smoke`|Production Go executable, six browser contexts, random deal through results on loopback port 18081|
|`make parity`|Go and TypeScript projections, invalid actions and seeded games|
|`make offline`|Install, stop the server, cold-start Chrome offline and complete shared-device games|
|`make native`|Expo production bundle exports for Android and iOS|
|`make release`|Isolated Compose test of HTTPS, WSS, restart, cached client and complete Redis loss|
|`make load`|Five simultaneous 12-seat rooms, reconnects and burst voting on a disposable server|
|`make audit`|Full npm advisory check including build and test dependencies and Go reachability scan|
|`make web`|Expo export into apps/client/dist|

The automated slice creates synthetic local screenshots in .local/screens. Do not capture real player data. [OpenAPI and JSON Schema](contracts/v1/openapi.json) cover the implemented v1 subset. See [M2 implementation and privacy notes](docs/online.md) for tests, release checks, expiry and observability.

For separate service development use `make dev`. The API reads LISTEN_ADDR, PUBLIC_ORIGIN, SESSION_DIGEST_KEY, WEB_DIR and either REDIS_URL or REDIS_HOST. The script supplies disposable values on loopback. See [release checks and rollback](docs/release.md).

## Planning documents

|Read|Use|
|---|---|
|[Issue index, epics and Mermaid graphs](docs/backlog.md)|38 GitHub-ready Markdown issues, prerequisites and critical path|
|[UI and motion design](design.md)|Screen layouts, interactions, original Lottie mascot and accessibility|
|[Wire contracts](docs/contracts.md)|HTTP, WS, privacy, errors and recovery|
|[Game specification](docs/engine.md)|Rules, proposed defaults, deterministic algorithms and parity|
|[State and retention](docs/storage.md)|Session deadlines, Redis transactions, expiry and local history|
|[Delivery](docs/delivery.md)|Milestones, security controls, testing, operations and Done|

## Architecture

```mermaid
flowchart LR
  Web[Expo Router and React Native Web] --> Online[Online client]
  Web --> Local[Pass and Play]
  Local --> TS[Pure TS reducer and bundled packs]
  Local --> History[Local results only]
  Online --> History
  Online -->|HTTPS and WSS| API[Go HTTP and WS]
  API --> Service[Room application service]
  Service --> Engine[Pure Go reducer]
  Service --> Redis[(Ephemeral Redis)]
  Service --> Packs[Release catalog]
  Packs --> Files[Embedded checksum-pinned artifacts]
  API --> Safe[Allowlisted OpenTelemetry]
```

Use React Native, Expo Router and strict TypeScript throughout the client. Home renders without a network request. Lazy-load session management inside online routes. Reuse presentation components with explicit view models. Keep credentials, entropy and rules outside routes. Go owns every online decision, including phase, randomization, membership and deadlines. HTTP writes commit once, then WebSocket subscribers read a safe projection. No direct client access to storage.

**Planning assumptions** — one region, one active Go process with in-process socket registry and one dedicated Redis primary at launch. Redis loss ends active games. The executable validates both word packs on startup. Same-origin web deployment uses secure cookies. Online play assumes people can discuss aloud or via their own voice channel. Online clues are typed. Offline clues can be spoken and confirmed locally. No voice service required. Product should review the [additional rules](docs/engine.md) before locking fixtures. Web-first release includes native build smoke tests. Native distribution and native online credential transport require a later release decision.

## First ten implementation tasks

Execute in this order for a single team. Parallelize KY-007 and KY-009 after KY-002.

1. [KY-001](docs/issues/KY-001.md) Pin tools, scaffold Expo and Go, start disposable services and CI.
2. [KY-002](docs/issues/KY-002.md) Check in strict public and self schemas plus positive and negative examples.
3. [KY-003](docs/issues/KY-003.md) Implement Go health checks and atomic Redis room writes.
4. [KY-004](docs/issues/KY-004.md) Issue temporary identities and authenticate requests.
5. [KY-005](docs/issues/KY-005.md) Create, join and read bounded rooms.
6. [KY-006](docs/issues/KY-006.md) Subscribe authorized members to current room views.
7. [KY-007](docs/issues/KY-007.md) Deal and project private cards in pure Go.
8. [KY-008](docs/issues/KY-008.md) Start once as host and recover the same private card.
9. [KY-009](docs/issues/KY-009.md) Connect the web screens.
10. [KY-010](docs/issues/KY-010.md) Make the two-window demonstration a required CI check.

### Reproducible demonstration

- Use two visible windows in **separate browser contexts** A and B. Two ordinary tabs share a cookie and intentionally share a seat. A creates as Rani and B joins as Dito using the displayed six-character code. Confirm both rosters change over WS. A cannot start yet.
- Join four anonymous API fixtures with their own cookie jars through the regular session and join endpoints. Verify six roster entries in both windows. Reject a B start and reject a spectator socket.
- Use a separate test composition root with the engine fixture in the rules document. A starts. At revision 7 both windows enter clues. A reveals Civilian / Pantai and B reveals Undercover / Gurun. Check each response and frame against its own allowlist. A shared civilian word may legitimately occur on several cards.
- Repeat A's request with the same key, disconnect B and reopen B's socket. Expect a single deal and the same B card, initially concealed. Check logs and persistent storage for canaries. Never relax minimum size, expose a debug deal route or force unequal cards in production.

## Target repository layout

The local branch is main. Assign CODEOWNERS and configure protected checks when a remote and maintainers are available. The layout includes later milestones.

```text
apps/client/app/                 Expo Router shell and online screens
apps/client/src/                 online, offline, ui, storage, i18n
services/api/cmd/kyra/           production composition
services/api/internal/           server and pure undercover rules
contracts/v1/                    openapi.json and recipient fixtures
fixtures/rules-v1/               synthetic vectors and expected views
services/api/internal/catalog/   shared English and Indonesian word banks
ops/                             isolated Redis and HTTPS proxy config
tests/e2e/                       Playwright and API participants
.github/workflows/               checks and deploy
```
