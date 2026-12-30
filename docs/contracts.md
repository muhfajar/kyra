# Online protocol v1

Proposed wire contract for KY-002. Use UTF-8 JSON under /api/v1, UTC RFC 3339 timestamps and opaque random IDs. Strings shown as r_ or g_ examples are shortened. Use 128 random bits in production. Requests and projections use closed schemas. Reject unknown fields, duplicate keys, invalid enum values and trailing input. Never accept a requester seat, chosen role, word, score, deadline, winner or arbitrary state from a client. Target seats are room-local integers. No query-string credentials.

## Session and HTTP

Use HTTPS with credentials on the same origin. Require exact configured Origin on browser writes and upgrades, including bootstrap. No wildcard CORS. Set Cache-Control: no-store on API successes and failures. Require application/json and Idempotency-Key (fresh UUID per intent) on every POST. Session creation is special because a new visitor has no actor yet. Retrying with an existing valid cookie returns that session. A lost initial response without a cookie can create an unused expiring session, never a membership. Never use knowledge of a retry key as authentication.

```http
POST /api/v1/sessions HTTP/1.1
Origin: https://play.example
Content-Type: application/json
Idempotency-Key: c7f85b40-161b-4be1-a19d-a30a971db66b

{}
```

```http
HTTP/1.1 200 OK
Set-Cookie: __Host-kyra=<opaque>; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400
Cache-Control: no-store
Content-Type: application/json

{"v":1,"roomId":null,"seat":null,"idleSeconds":86400}
```

Set the secure cookie with Max-Age=86400 only on issue. The v1 field idleSeconds reports the remaining lifetime rounded up. Session expiry is absolute and cannot slide. HTTP 429 returns RATE_LIMITED with Retry-After 60. On resume, return the current room ID and seat only if membership is still valid. Session continuity depends on retaining the cookie. A fresh identity cannot claim an existing seat by name. Do not silently join a game again after session loss.

|Method and path relative to /api/v1|Body or rule|Success|
|---|---|---|
|POST /sessions|{}|200 session summary|
|POST /rooms|Create below, settings immutable for this room|201 membership receipt|
|POST /rooms/join|Join below, lobby only|200 membership receipt|
|GET /rooms/{id}|Member only|200 public view|
|GET /rooms/{id}/self|Member only|200 self view|
|POST /rooms/{id}/start|expectedRevision only, host in lobby|200 command receipt|
|POST /rooms/{id}/actions|One command below|200 command receipt|
|GET /rooms/{id}/stream|WebSocket upgrade, member only|101 then v1 frames|
|GET /health/live and /health/ready|No body, infrastructure only|200 or 503 with status only|

The host can include `categories` when creating a room. Omission selects all categories for `wordLocale`. Supply a nonempty list of unique category filenames without the JSON extension. Unknown categories, duplicates, null and empty lists return `INVALID_INPUT`. Order has no effect on request retries. Guests inherit the room settings. The server draws uniformly across eligible pairs and keeps the drawn category private.

Create request, create receipt and guest join request in order.

```json
{"displayName":"Rani","game":"undercover","wordLocale":"id","categories":["animals","music"],"mrWhite":false}
```
```json
{"v":1,"roomId":"r_K8n2jQ","code":"H7K4TW","seat":1,"revision":1}
```
```json
{"code":"H7K4TW","displayName":"Dito"}
```

Guest receipt has seat 2 and revision 2. Trim and normalize names to NFC, allow 1–24 Unicode scalar values without controls or bidi overrides. Compare using the engine normalization for uniqueness. Render as text. Normalize codes by trimming and uppercasing ASCII. Generate uniformly from ABCDEFGHJKLMNPQRSTUVWXYZ23456789. A code is an invitation, never a membership credential. Proposed limit of one current room per identity. Rejoining the same lobby returns existing membership. Starting or joining another room while active returns ROOM_BUSY. A finished membership can be released with leave.

Start request and receipt after four additional joins.

```json
{"expectedRevision":6}
```
```json
{"v":1,"roomId":"r_K8n2jQ","revision":7,"gameId":"g_X7Da","accepted":true}
```

All room mutations except create and join require expectedRevision. Use null gameId before start. A leave returns just the receipt even when the room closes. Read views via socket or GET. Examples below are independent action bodies, one per POST.

```json
[
  {"type":"clue","expectedRevision":7,"text":"Ombak"},
  {"type":"advance","expectedRevision":13},
  {"type":"vote","expectedRevision":14,"targetSeat":3},
  {"type":"guess","expectedRevision":20,"text":"Pantai"},
  {"type":"passGuess","expectedRevision":20},
  {"type":"transfer","expectedRevision":9,"targetSeat":2},
  {"type":"leave","expectedRevision":4}
]
```

Transfer requires the current host and a different connected member. Leave is allowed in lobby or finished. Midgame disconnect preserves the seat. Advance is host-only in discussion. Other authorization follows the [engine](engine.md). Return only the caller's own acknowledgement. Commands commit one revision each, including votes. Concurrent voters on a stale revision fetch current views and check phase, round, ballot and hasVoted before resubmitting an unchanged choice with a new key. Cancel on any ballot change. Never move a choice into a revote automatically.

**Replay contract** — validate session first. Scope keys by principal and UUID. Match method, actual path and canonical typed payload using a keyed digest. Check replay before revision checks. Within retention return the same status and minimal receipt on identical committed requests, even for leave. A receipt confers no access. Reuse with different parameters returns KEY_REUSED. Cache successful writes only. After ambiguous network failure retry identical bytes and key with bounded backoff. Never retry a stale payload blindly. Stop when the session expires. See [atomic commit](storage.md).

```json
{"v":1,"error":{"code":"STALE_REVISION","retryable":false,"currentRevision":16},"requestId":"req_201bf9"}
```

|HTTP|Codes and handling|
|---|---|
|400 / 413 / 415|INVALID_INPUT, TOO_LARGE, JSON_REQUIRED. Correct input.|
|401 / 403|SESSION_EXPIRED, ORIGIN_DENIED, FORBIDDEN. Stop writes. No seat recovery by code.|
|404 / 410|ROOM_UNAVAILABLE for unknown code or nonmember read. ROOM_EXPIRED only with evidence of prior membership. Clear room memory.|
|409|STALE_REVISION, KEY_REUSED, ROOM_BUSY, ROOM_FULL, NAME_TAKEN, GAME_STARTED, INVALID_PHASE, ALREADY_ACTED. Refresh or correct intent.|
|422|PLAYER_COUNT, INVALID_TARGET, INVALID_CLUE, INVALID_GUESS. Show localized validation.|
|429 / 503|RATE_LIMITED, TEMPORARILY_UNAVAILABLE. Respect Retry-After seconds and retry with same key.|

Only 429 and 503 are retryable HTTP results. Only STALE_REVISION carries currentRevision, visible to an authenticated member. Never echo payloads, credentials or internal exceptions.

## WebSocket

Negotiate subprotocol kyra.v1 over WSS. Authenticate before upgrade. Register an authorized connection, read current state, send room.snapshot then self.snapshot from the same revision, then process queued hints newer than that revision. Send both views on every committed change, using independent serialization per recipient. No private payload on a shared channel. One ordered writer per connection. The following public projection is the complete room.snapshot data and GET room body.

```json
{
  "v":1,"roomId":"r_K8n2jQ","code":"H7K4TW","revision":7,
  "expiresAt":"2026-12-28T10:30:00Z","hostSeat":1,
  "settings":{"game":"undercover","wordLocale":"id","categories":["animals","music"],"mrWhite":false},
  "members":[
    {"seat":1,"displayName":"Rani","active":true},
    {"seat":2,"displayName":"Dito","active":true},
    {"seat":3,"displayName":"Ayu","active":true},
    {"seat":4,"displayName":"Jo","active":true},
    {"seat":5,"displayName":"Eka","active":true},
    {"seat":6,"displayName":"Rio","active":true}
  ],
  "game":{"id":"g_X7Da","rulesVersion":1,"phase":"clues","round":1,
    "turnSeat":1,"clues":[],"ballot":null,"reveals":[],"winner":null}
}
```

For room.snapshot use the same envelope as below with type room.snapshot and data equal to the preceding object. GET self returns just data. These are separate wires for A and B.

```json
{"v":1,"type":"self.snapshot","data":{"v":1,"roomId":"r_K8n2jQ","revision":7,"seat":1,"card":{"role":"civilian","word":"Pantai"},"hasVoted":false,"canGuess":false}}
```
```json
{"v":1,"type":"self.snapshot","data":{"v":1,"roomId":"r_K8n2jQ","revision":7,"seat":2,"card":{"role":"undercover","word":"Gurun"},"hasVoted":false,"canGuess":false}}
```

- Lobby game and card are null. White's word is null. Eliminated and finished cards are null. hasVoted is false outside an open ballot. canGuess is true for only the eligible White during guess.
- Game phase enum is clues, discussion, vote, revote, guess, finished. turnSeat is null outside clues. Clues are ordered objects with seat and text. Ballot is null except during vote and revote. Only counts and eligible targets appear. Reveals accumulate explicitly eliminated roles only. Winner is null until finish, then civilian, undercover or mrWhite. Finished game adds endedAt UTC. Members retain public active status. No hidden survivors are disclosed.
- Example game fragment during a later revote follows. No voter IDs or per-target tallies.

```json
{"id":"g_X7Da","rulesVersion":1,"phase":"revote","round":2,"turnSeat":null,
 "clues":[{"seat":1,"text":"Biru"},{"seat":2,"text":"Panas"},{"seat":3,"text":"Air"},{"seat":5,"text":"Libur"},{"seat":6,"text":"Pasir"}],
 "ballot":{"candidates":[2,3],"cast":1,"required":5},
 "reveals":[{"seat":4,"role":"civilian","round":1}],"winner":null}
```

Presence is an independent replaceable snapshot on connect and change. Application heartbeat is the only permitted client message. Send every 15 seconds, reply with pong, renew connection lease only while authenticated. Examples in order show presence, heartbeat, reply and terminal event.

```json
{"v":1,"type":"presence.snapshot","data":{"roomId":"r_K8n2jQ","onlineSeats":[1,2]}}
```
```json
{"v":1,"type":"ping"}
```
```json
{"v":1,"type":"pong"}
```
```json
{"v":1,"type":"room.closed","data":{"reason":"ROOM_EXPIRED"}}
```

Buffer matching room and self views by roomId and revision, replace atomically, ignore older pairs. Never display an old card while waiting. Full snapshots permit revision jumps. Discard obsolete socket generations. Recheck room and authorization on each send and heartbeat, compare revisions on heartbeat to repair lost notifications. Bound queue to 16 change hints, coalesce to latest or disconnect 1013. Close 1008 on invalid input, 4401 on session expiry, 4403 on removed membership, 4410 on expiration, 1012 on restart. Use room.closed with ROOM_UNAVAILABLE for other terminal room loss. Clear secrets and stop retries on terminal codes. On network loss retry with full jitter up to min(15s, 0.5s × 2^attempt), offer manual retry after eight failures. Reopen authenticated socket and replace both views before accepting input. No replay log or client-supplied state.
