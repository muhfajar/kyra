# KYRA · Undercover

KYRA is a bilingual social deduction party game for groups of 6–12. Ship Undercover on the web first with a shared Expo client. Online groups use separate devices and a Go authority. Pass & Play runs entirely on one device. No accounts, login, ads, purchases or subscriptions. Only the last 50 completed games stay on the device.

## Play offline on one device

For the standalone web game use Node 26.8.2, pnpm 12.4.2, Python 3 and Make. Install the client dependencies once.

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

Use macOS or Linux, Go 1.25.14, Node 26.8.2, pnpm 12.4.2, Redis 7 with redis-server on PATH, OpenSSL, curl, Bash and Make. The demo uses installed Google Chrome on macOS or a Playwright Chromium install. Set CHROME_BIN for another Chrome location. Normal development, smoke and integration checks also need local PostgreSQL server tools (initdb and pg_ctl on PATH or available via pg_config). Run as a regular user.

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

**Play with random deals.** Run `make dev` and open [localhost:8080](http://localhost:8080) in separate Chrome profiles. Use localhost exactly for the local secure-cookie exception. The normal server requires six independent sessions and never auto-fills seats. Two players can receive the same role. Use `PORT=8081 make dev` if the port is taken. The client is a static Expo web export. Restart the command after client edits. Stop with Ctrl+C. Each launch uses isolated Redis and PostgreSQL Unix sockets with temporary data directories. Stopping clears the local game.

|Command|What it verifies|
|---|---|
|`make check`|Go formatting, vet, unit tests, TypeScript, Prettier, v1 schema and privacy fixtures|
|`make integration`|Disposable PostgreSQL and Redis, race detector, concurrent votes, expiry, host election, recovery, canaries and local OTLP collector|
|`make slice`|Two-window games with transfer, two ties, Civilian victory, White guess after reload and scripted demo seats. Use `HEADED=1 make slice` to watch.|
|`make smoke`|Production Go executable, six browser contexts, random deal through results on loopback port 18081|
|`make parity`|Go and TypeScript projections, invalid actions and seeded games|
|`make offline`|Install, stop the server, cold-start Chrome offline and complete shared-device games|
|`make native`|Expo production bundle exports for Android and iOS|
|`make web`|Expo export into apps/client/dist|

The automated slice creates synthetic local screenshots in .local/screens. Do not capture real player data. [OpenAPI and JSON Schema](contracts/v1/openapi.json) cover the implemented v1 subset. See [M2 implementation and privacy notes](docs/online.md) for tests, release checks, expiry and observability.

For separate service development, `docker compose up -d` starts optional disposable Redis and PostgreSQL on loopback ports 16379 and 15432. Stop with `docker compose down`. See .env.example for names to export manually, including a random SESSION_DIGEST_KEY of at least 32 bytes. Use the API module directory for the sample WEB_DIR. Keep local settings out of source control.

## Planning documents

|Read|Use|
|---|---|
|[Issue index, epics and Mermaid graphs](docs/backlog.md)|38 GitHub-ready Markdown issues, prerequisites and critical path|
|[UI and motion design](design.md)|Screen layouts, interactions, original Lottie mascot and accessibility|
|[Wire contracts](docs/contracts.md)|HTTP, WS, privacy, errors and recovery|
|[Game specification](docs/engine.md)|Rules, proposed defaults, deterministic algorithms and parity|
|[State and retention](docs/storage.md)|DDL, indexes, Redis transactions, expiry and local history|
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
  Service --> Packs[Pack files and release lookup]
  Packs --> PG[(PostgreSQL metadata)]
  API --> Safe[Allowlisted OpenTelemetry]
```

Use React Native, Expo Router and strict TypeScript throughout the client. Home renders without a network request. Lazy-load session management inside online routes. Reuse presentation components with explicit view models. Keep credentials, entropy and rules outside routes. Go owns every online decision, including phase, randomization, membership and deadlines. HTTP writes commit once, then WebSocket subscribers read a safe projection. No direct client access to storage.

**Planning assumptions** — one region, one active Go process with in-process socket registry and one dedicated Redis primary at launch. Redis loss ends active games. PostgreSQL maintains nonsecret release metadata. Same-origin web deployment uses secure cookies. Online play assumes people can discuss aloud or via their own voice channel. Online clues are typed. Offline clues can be spoken and confirmed locally. No voice service required. Product should review the [additional rules](docs/engine.md) before locking fixtures. Web-first release includes native build smoke tests. Native distribution and native online credential transport require a later release decision.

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
content/                         reviewed offline and server pack sources
db/migrations/                   metadata only
ops/                             compose, proxy, collector and runbooks
tests/e2e/                       Playwright and API participants
.github/workflows/               checks and deploy
```
