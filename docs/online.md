# Online Undercover · M2

The [play instructions](../README.md) cover the two-window demo and normal development server. The [v1 schema](../contracts/v1/openapi.json) describes the shipped HTTP and frame payloads. The [rules](engine.md) include proposed defaults for teams to review.

## Implementation map

|Issues|Implementation and evidence|
|---|---|
|KY-011–014|Redis connection leases, deadline scan, host election and transfer in [presence.go](../services/api/internal/server/presence.go), authorized snapshot replacement in [stream.go](../services/api/internal/server/stream.go) and [api.ts](../apps/client/src/api.ts). See the presence, recovery and transaction tests.|
|KY-015–016|[Shared catalog](../services/api/internal/catalog) with 300 pairs in 20 categories per locale. Both builds verify the same checksums and reject malformed content.|
|KY-017–020|[Language-neutral traces](../fixtures/rules-v1) and [pure rules](../services/api/internal/undercover/round.go). Seven scenarios and 248 command checkpoints cover all winner paths, two and three-way ties, invalid commands, White guess/pass and eliminated actors.|
|KY-021–022|[Room transactions](../services/api/internal/server/store.go), [online table](../apps/client/src/Table.tsx), [full browser tests](../tests/e2e/round.mjs). Lottie cards mark a revote and paper stars mark victory.|
|KY-031|[Schema canaries](../tests/contracts.mjs), [room authorization and replay](../services/api/internal/server/online_test.go), [socket recovery](../services/api/internal/server/stream_test.go), [browser privacy](../tests/e2e/slice.mjs).|
|KY-033|[Telemetry](../services/api/internal/server/telemetry.go) and [local collector test](../services/api/internal/server/telemetry_test.go).|

## Operational behavior

- One active Go process owns the live sockets. Redis is the authority for sessions, membership, pending ballots, cards and the latest board. A replacement Go process needs the same digest key, Redis data and origin. The test runner deliberately discards its data on exit.
- Each connection has a 45-second lease in a room sorted set. A 15-second ping renews only the connection lease and checks the latest room revision. On the final socket closing, host absence is observed by the one-second sweep. After 60 seconds of detected absence the earliest connected remaining seat takes over. With nobody connected, election waits. A host can transfer directly to a connected player, including a spectator.
- Idle expiry is 30 minutes since the last accepted game or membership change. A live socket, retry or automatic election does not extend it. Reconnect requires the original cookie. No replacement player may claim a missing seat. A required actor who disconnects can stall a round until they reconnect or the room expires.
- Each accepted action commits once. A voter can retry a stale revision only after matching public and self reads of the same game, phase and round while still eligible. A revote clears all earlier choices. A host who has been eliminated can still open voting.
- The binary verifies all embedded category files against release digests before listening. To update a pack, review it with speakers of the language, run `make packs` to refresh the checksum manifest, then test and rebuild both applications together.
- A session lasts up to 24 hours from issue. Redis retains its original TTL across reads, pings, retries, joins and actions. An admitted session caps the room deadline, even if that seat later leaves. See [release operations](release.md).
- By default the server generates spans, metric instruments and JSON logs locally without exporting. Set OTEL_EXPORTER_OTLP_ENDPOINT to a trusted OTLP/HTTP collector base URL to export traces and metrics. Operations record the fixed operation name, outcome and duration. kyra.connections counts attached sockets. kyra.events records transaction retries, expiries and socket write failures. Export uses a bounded batch queue and periodic metrics. Collector errors produce a fixed warning. Dropped spans are acceptable during outages.

## Privacy and failure boundaries

|Boundary|Allowed|Excluded|
|---|---|---|
|Browser|Public table, own private view in volatile state, temporary HttpOnly cookie, device locale|Other cards, raw ballots, automatic reveal on recovery, persistent private data|
|HTTP and WebSocket|Origin-checked writes and upgrades, session-bound seat, strict action keys, member-only snapshots|Client-supplied actor, room state or outcome, plaintext request logging, raw errors|
|Reverse proxy for deployment|TLS, WS upgrade and route-template metrics|Caching API traffic, raw path or header logging, payload capture. Verify proxy policy in staging.|
|Redis|Expiring restricted gameplay state and receipt digests|Long-term history, backups and durable command traces|
|Logs and telemetry|Fixed operation and event vocabulary, duration, generated trace ID|User-controlled labels, cookies, aliases, IDs, clues, room codes, words and votes|

Automated tests use synthetic data. The local browser checks never require a public server or live collector. Before release, independently review the bilingual word choices and trace expectations. Validate proxy settings, capacity and real collector behavior in staging. A player can deliberately type a secret as a public clue. The game does not inspect the meaning of clues.
