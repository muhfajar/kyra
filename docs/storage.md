# Data boundaries and cleanup

## PostgreSQL

**No secret roles, words, assignments, ballots, game records, aliases or player identifiers in PostgreSQL.** No JSON state, command journal, analytics events or transactional outbox carrying gameplay. Use opaque pack IDs and a digest of the entire release artifact, never individual word hashes. Durable scope is release metadata only.

```sql
BEGIN;
CREATE TABLE rules_release (
    version integer PRIMARY KEY CHECK (version > 0),
    published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE pack_release (
    pack_id uuid PRIMARY KEY,
    rules_version integer NOT NULL REFERENCES rules_release(version),
    locale text NOT NULL CHECK (locale IN ('id', 'en')),
    release_no integer NOT NULL CHECK (release_no > 0),
    artifact_sha256 bytea NOT NULL CHECK (octet_length(artifact_sha256) = 32),
    pair_count integer NOT NULL CHECK (pair_count > 0),
    active boolean NOT NULL DEFAULT false,
    published_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (rules_version, locale, release_no)
);
CREATE UNIQUE INDEX pack_one_active
    ON pack_release (rules_version, locale) WHERE active;
COMMIT;
```

The unique version index supports release history and foreign key lookup. The partial index supports the active lookup below. No additional indexes until query evidence warrants them.

```sql
SELECT pack_id, release_no, artifact_sha256, pair_count
FROM pack_release
WHERE rules_version = $1 AND locale = $2 AND active;
```

A migration owner applies version-tracked migrations once. A release job validates the bundled artifact, checks pair count and checksum and switches active rows in one transaction under a lock on the rules row. Require one matching row per locale in readiness. Runtime role has SELECT only. Keep immutable versions for rollback. Never log SQL arguments. Test migration upgrade, rollback on a fresh disposable DB, simultaneous activation and dump inspection. No player cleanup job is required in PostgreSQL.

Ship separate reviewed files with server and offline builds. Online pack selection and permutation stay private even if the offline catalog is inspectable. Load validated active metadata and files into process memory at boot. Pin pair and rules version in Redis at start. Continue running games during a PostgreSQL outage. A running instance may start games from its validated cache. A cold process without validated packs fails readiness. The browser test launcher alone uses a fixed deal provider.

## Redis inventory

Proposed single primary, no AOF, RDB, durable replicas, backups, swap dumps or command capture. Restrict network, service ACLs and diagnostics, disable slow-command argument capture, use encrypted transport outside local development and noeviction. Reject new writes on capacity failure. No shared cache instance with unrelated services. Prefix all keys with ky:v1:. Braces below denote placeholders. sid is a keyed digest of the random 32-byte cookie. Never expose raw credentials or Redis keys to clients or telemetry.

|Suffix|Contents|Lifetime and deletion|
|---|---|---|
|session:{sid}|Anonymous principal, current room and seat pointer if any|60 min sliding on successful authenticated use including validated ping. Clear invalid room pointer lazily.|
|code:{code}|Room ID|Same absolute deadline as room. Verify reverse mapping before use or delete.|
|room:{rid}|Room record, sid digest to seat map, revision, host, increasing seat numbers, aliases, settings, public phase, clues, reveals, timestamps|30 min idle. Remove on last lobby or finished leave.|
|secret:{rid}|Restricted reducer fields including hidden roles, selected words, ballots and pending guess|Room deadline, only while playing. Erase each ballot on resolution, never save guess text, delete whole key at finish.|
|presence:{rid}|Sorted set of seat-prefixed random connection IDs scored by lease expiry in milliseconds|45 s leases refreshed every 15 s, key expires at last lease or room deadline, whichever comes first. Remove disconnected connection immediately.|
|absent:{rid}|Host grace deadline|Until election, reconnect or room deadline. Inspect on periodic scan of live rooms.|
|receipt:{sid}:{uuid}|Keyed request fingerprint, original status and minimal receipt|60 min fixed, independent of room. No body, name, guess, ballot or card.|
|limit:{bucket}:{digest}|Counter keyed by temporary keyed network or session digest|Fixed 60 s window. Drop digest key material on rotation.|
|deadlines|Sorted set of room IDs scored by absolute expiry|No key TTL. Remove per-room entries on close or sweep every second.|

All values carrying names or state are temporary. Public views are explicit DTOs built from allowlists. Never return a raw Redis value. Keep stable memberships separate from stored public elimination records. A finished room may drop leaving members without rewriting the recorded outcome. Store initial player count for history.

### Atomic write and expiry semantics

1. Validate shape, size and origin, apply throttles, resolve session. Use authoritative server time from Redis TIME. WATCH the session, receipt, code, room, members and secret keys relevant to the operation, plus affected session or presence keys when needed. For joins watch the code first and re-read after watching the mapped room. For creates reserve a random unused code inside the same watched transaction, retrying collisions up to 10 times.
2. Check receipt. For a fresh intent validate logical deadline, membership, host, revision and phase. Reject expired state even if Redis has not reclaimed it. Fail closed if required keys are missing. Never regenerate a missing deal. Validate storage types before writes and discard secret input after reduction.
3. Compute next state locally. Only create, new join, start, accepted game commands, explicit transfer and leave reset inactivity. Automatic election, retries, rejected actions, reads, subscriptions, presence and pings do not. Set deadline to activity time + 1,800,000 ms. Clamp short leases to that deadline. Recheck time before commit.
4. MULTI/EXEC the bounded writes with explicit absolute expiry (SET PXAT or PEXPIREAT), revision +1, index update and receipt. Refresh **every** surviving room-scoped primary key including unchanged membership and code. Delete obsolete secrets in the same commit. No external calls inside the transaction. Retry WATCH conflicts from fresh reads up to five times, then 503. Redis transactions cannot roll back runtime command errors. Verify every reply, quarantine inconsistent rooms and return unavailable on any partial failure. Require matching state versions between room and live secret. Never publish on uncertainty.
5. After commit notify the in-process registry with room ID and revision only. A lost hint is repaired on heartbeat. Return receipt. Handle an ambiguous EXEC result by checking the same receipt before issuing a new mutation.

Read coherent snapshots with one transactional read or atomic read script. Check session pointer, reverse membership, deadline and live deal integrity before projection. Store only the current state. Expired dangling session pointers confer no permissions. If a room is gone and prior membership cannot be established, return ROOM_UNAVAILABLE. If Redis is unreachable return 503. On actual Redis loss discard live UI state and require a new session and room.

**Cleanup** — scan the room deadline index with a batch hint of 100, verify score and room deadline again atomically, close local sockets and remove stale index entries. Absolute TTLs reclaim keys even when the worker was down. Never delete a recycled code unless it still maps to the old room. Clear session pointers conditionally on room match or on next read. Reconcile live registry against deadlines every second for timely close. A disconnected browser clears its own card at its last known deadline pending resync.

**Host election assumption** — prune expired leases on reads and in a one-second live-room sweep. On final connection loss allow 60 seconds after detected absence. A lobby host who has not connected yet gets the same grace from creation. A heartbeat or reconnection before due cancels election. At due time watch relevant leases and host, then choose the earliest joined connected member, including spectators. With nobody connected keep the pending election and resolve on next eligible connection. A voluntary host leave in lobby or finished state immediately assigns the earliest connected remaining seat or earliest remaining seat with grace. Empty rooms close. A successful election increments revision without extending expiry.

## Local result schema

```json
{"schema":1,"gameId":"g_37a25f74d6e28fe0ab87314c715da123","game":"undercover","mode":"online","endedAt":"2026-12-28T10:19:13.000Z","playerCount":6,"rounds":3,"winner":"civilian","wordLocale":"id"}
```

Use mode online or offline and a fresh local UUID for offline play. Strictly project these fields from terminal state. No code, aliases, own role, clues, words, votes, credentials or per-player result. Store on each observing device only. Use IndexedDB with gameId primary key and a compound endedAt/gameId index on web, Expo SQLite with equivalent constraints on native. In one transaction validate, insert if absent and remove rows after the newest 50 by descending endedAt and gameId. Use UTC ISO timestamps with consistent precision. Suppress repeat writes for an already observed finish, including after clear on the current screen. Confirm clear-all locally. Handle corrupt entries by dropping invalid rows, report unavailable storage nonfatally and never queue a remote write. Device/browser reset removes history. Keep language preference in a separate local setting.
