# Delivery and release gates

## Milestones

Proposed planning ranges assume two Go engineers, two client engineers, shared QA and platform support, and product access for rule review. Use two-week iterations. Reforecast after the first slice. Staffing, throughput and dates are assumptions. The [critical path](backlog.md) uses relative weights, not elapsed days.

|Milestone|Proposed window|Issues|Exit demonstration|
|---|---|---|---|
|M1 Private deal|Iterations 1–2|001–010|Two browser contexts plus four API seats. Distinct private cards, one authoritative deal, no cross-seat disclosure.|
|M2 Online game|Iterations 3–5|011–022, 031, 033|A group finishes both White variants in real browsers, transfers host, reconnects, and expires an idle room. Telemetry and negative tests pass.|
|M3 Offline and bilingual web|Iterations 4–6|023–030|Install once, cold-launch offline, finish in both languages, verify local cap and match both engines.|
|M4 Release|Iterations 7–8|032, 034–037|Staging matrix passes, operations rehearse rollback and approve web rollout.|
|M5 Follow-up|After launch|038|[Four-hour synthetic soak](soak.md) with memory and cleanup report.|

P0 blocks the owning milestone. P1 is committed release work that may move within the plan. P2 is follow-up. No fixed product requirement is optional. Size by combined implementation and verification effort. S is a small localized change, M one bounded component, L an integrated feature, XL requires decomposition before scheduling. Use weights 1, 2, 4 and 8 respectively.

**Sequencing** — first converge on the public and private schemas. Client builds against fixtures while Go builds membership and streaming. QA prepares independent cookie jars. After M1, split into room reliability, rule vectors and content, and client recovery. Run privacy checks and telemetry in parallel. Start offline implementation once vectors and packs exist. Integrate both result paths before the PWA release test. Reserve a staging window for failure injection and rollback. The issue index groups by milestone, with stable IDs regardless of delivery order.

**Decisions to record** — product signs off role counts, role visibility, parity, disconnected-seat policy, and proposed word lists before golden vectors are frozen. Engineering verifies memory capacity, single-process limits and the Redis loss model before staging. QA owns evidence. Release lead records go or hold and the previous compatible artifact IDs. No publication or production change is part of this planning handoff.

## Verification strategy

|Layer|Required coverage|Evidence|
|---|---|---|
|Go reducer|6–12 × White on/off, role counts, invalid moves, ties, guess precedence, one finish, invariants|Table tests and fuzz seeds, no transport imports|
|TS reducer|Identical vectors, frozen previous state, local shuffle bounds, offline-only dependency graph|Canonical diff and generated trace summary|
|HTTP and WS|Validate requests and both projections, invalid origins, member isolation, duplicate keys, retries and out-of-order updates|Contract checks plus synthetic frame allowlist assertions|
|Real services|Actual Redis expiry, WATCH contention, code collisions, restart, orphan cleanup, hard session cap and release digests|Isolated integration job, Go race detector, controlled time tests plus real TTL smoke|
|UI|Role concealment, pass screens, spectator controls, double submits, empty states and localization|Component tests and keyboard review|
|Browser|Chromium, Firefox and WebKit, mobile viewport and desktop. Check install on a physical supported mobile browser.|M1 on every PR, full journeys nightly and before release|
|Offline|Warm installation, then cold browser restart offline, no session or API calls, cache update and history eviction|Network assertions, cache inventory and completed game|
|Release|Concurrent commands, slow consumers, lost hints, process death, Redis loss, upgrade and rollback|Staging report with build IDs, synthetic metrics and recovery times|

For an online end-to-end run, join six independent users, complete a clue cycle, transfer host, test a rejected guest advance, trigger a tie and revote, reconnect before voting and finish. Repeat at 12 players and exercise White correct, wrong and pass outcomes. Assert eliminated seats cannot participate. Test expiry at 1,799 and 1,800 seconds with a fake clock. Preserve only sanitized assertions. No production payloads or screenshots containing real player information in CI.

### Privacy and operational controls

- Treat the browser as untrusted. Enforce host, actor, phase, target and membership on Go. Public role reveal is restricted to completed eliminations. No raw ballot, guess or private role broadcast. A shared device cannot protect against someone inspecting process memory. Explain that limitation in local setup.
- Start with 4 KiB HTTP bodies, 256-byte incoming heartbeat frames, 3 sockets per session, 10 room creations and 30 join attempts per minute per session, 120 join attempts per minute per temporary network bucket and 120 actions per minute per session. Use trusted proxy address derivation only. Load-test shared Wi-Fi and adjust limits based on evidence. Reject oversized input before parsing.
- Serve TLS only, no third-party scripts, strict same-origin policy and CSP validated against the Expo export. Disable proxy caching, API body capture, access logs with raw paths, Redis command diagnostics and crash dumps. Keep secrets in deployment configuration. Never persist active state in browser storage, URLs, service worker responses or debug tools.
- Precache only a versioned allowlist of static shell resources, fonts, dictionaries, offline packs and local routes. Mark ready after every required file is present. Online API paths bypass cache entirely. Roll back incomplete installs, defer worker activation during active games and retain assets for existing tabs.
- Use structured JSON with fixed fields only. Accept opaque request and trace IDs, route templates, duration, outcome and enum error codes. Disable automatic URL, header, query, SQL argument, baggage and exception capture. No aliases, IPs, cookies, tokens, room or game identifiers, codes, clues, words, assignments, votes, guesses or user-supplied strings in logs, spans, metrics or alerts.

```json
{"level":"info","event":"command.completed","route":"/api/v1/rooms/{id}/actions","status":200,"durationMs":18,"traceId":"bcd01234bcd01234bcd01234bcd01234"}
```

Instrument HTTP handler → room commit → Redis operation with OpenTelemetry. Measure commit-to-socket-write separately from browser-observed latency. Export through a bounded asynchronous collector queue. Count dropped telemetry locally. No user-level analytics. Use counters for commands by result, stale revisions, retries, closures and disconnects, gauges for active rooms, sockets, due cleanup and Redis memory, histograms for request and delivery latency. Suggested retention is seven days for sanitized logs and traces and thirty days for aggregate metrics.

### Staging targets and response

Initial targets are hypotheses for sizing. Simulate 100 rooms of 12 sockets for 30 minutes, stagger starts and burst simultaneous voting. Include 10% reconnects and slow readers. Require zero duplicate transitions, zero unauthorized disclosures, p95 accepted HTTP writes below 300 ms and p95 commit to healthy browser render below 1 second in-region. Verify by synthetic client timestamps with synchronized clocks. Report stale ballot retries separately from service errors. Recheck cleanup after the inactivity window.

|Trigger|First response|
|---|---|
|Any confirmed privacy leak|Stop affected delivery immediately, restrict access, notify incident lead, roll back unsafe build and invalidate affected sessions. Do not copy secrets into incident tickets.|
|5xx over 1% or p95 writes over 300 ms for 5 min with at least 100 writes|Compare deployment time, store latency and failed commits. Halt rollout and revert regression.|
|p95 socket write delay over 1 s for 5 min with 100 deliveries|Inspect queue saturation and heartbeat recovery. Shed slow sockets and verify resubscription.|
|Redis memory above 75% for 10 min or cleanup overdue by 60 s|Inspect expiry worker and aggregate key counts. Limit new rooms before exhaustion. Never dump values.|
|Collector unavailable for 5 min|Inspect exporter drops and restart collector independently. Keep games running.|

**Deploy** — build immutable web assets and Go image, verify dependency checks and pack digests, check Redis compatibility, verify readiness and publish compatible clients. Use one active socket owner. Stop new admissions, drain requests and close sockets with 1012 before switching Go versions. Keep Redis deadlines intact. Check synthetic create/join/start and offline launch after each change. Monitor for at least 30 minutes. For incompatibility keep the previous server until active games finish or expire. Never silently reinterpret live rules. Restore previous compatible image and shell on failure, keep old asset URLs valid, verify reconnect and never recreate expired data.

## Definition of Done

- [ ] Issue acceptance criteria and dependencies verified. Product assumptions touching this feature are recorded.
- [ ] Reviewed PR includes code, negative tests, updated contracts, translations and operational notes as applicable.
- [ ] Formatting, lint, strict TypeScript, Go tests, race checks and applicable integration, parity and browser jobs pass. Record any skipped job and hold its gate.
- [ ] No unauthorized data crosses projections, storage or observability boundaries. Rejected or retried commands leave state consistent.
- [ ] UI handles loading, failure, retry, narrow viewport, keyboard and privacy concealment in both locales. Offline paths work without a session.
- [ ] Data changes have tested upgrade and recovery paths. Release-impacting changes include a rollback plan and sanitized evidence.
- [ ] No unresolved critical or high-severity correctness, privacy or data-loss defect. Gate owner records verification against a build or commit.
