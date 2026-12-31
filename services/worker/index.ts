import { DurableObject } from "cloudflare:workers";
import { digest, fail, id, json, parse, reject, type Input } from "./protocol";
import {
  command,
  create,
  join,
  mine,
  minute,
  newCode,
  publicRoom,
  type Room,
} from "./room";

interface Env {
  GAME: DurableObjectNamespace<GameHub>;
  ASSETS: Fetcher;
}
type Session = { end: number; roomId?: string };
type Receipt = { hash: string; status: number; body: object };
type SocketInfo = { sid: string; roomId: string };
const hour = 60 * minute;
const routes: Record<string, string> = {
  "POST sessions": "session",
  "POST rooms": "create",
  "POST rooms/join": "join",
  "GET rooms/:id": "room",
  "GET rooms/:id/self": "self",
  "GET rooms/:id/stream": "stream",
  "POST rooms/:id/start": "start",
  "POST rooms/:id/actions": "action",
};
export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        if (
          url.protocol !== "https:" &&
          url.hostname !== "localhost" &&
          url.hostname !== "127.0.0.1"
        )
          fail("ORIGIN_DENIED");
        const origin = req.headers.get("Origin");
        if (
          (origin !== null ||
            req.method === "POST" ||
            url.pathname.endsWith("/stream")) &&
          origin !== url.origin
        )
          fail("ORIGIN_DENIED");
        if (req.method === "GET" && url.pathname === "/api/v1/health/live")
          return json({ status: "ok" });
        return await env.GAME.getByName("kyra-v1").fetch(req);
      } catch (e) {
        return reject(e);
      }
    }
    const asset = await env.ASSETS.fetch(req);
    const response = new Response(asset.body, asset);
    const h = response.headers;
    h.set(
      "Cache-Control",
      url.pathname.startsWith("/_expo/static/")
        ? "public,max-age=31536000,immutable"
        : "no-cache",
    );
    h.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' " +
        url.origin.replace(/^http/, "ws") +
        "; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    h.set("X-Content-Type-Options", "nosniff");
    h.set("Referrer-Policy", "no-referrer");
    h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    h.set("Cross-Origin-Resource-Policy", "same-origin");
    h.set("X-Frame-Options", "DENY");
    if (url.protocol === "https:")
      h.set("Strict-Transport-Security", "max-age=31536000");
    return response;
  },
} satisfies ExportedHandler<Env>;

// One authority keeps the room directory, identity and command receipts atomic.
export class GameHub extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS items (k TEXT PRIMARY KEY, data TEXT NOT NULL, until INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS due ON items(until)",
    );
  }
  private get<T>(key: string): T | undefined {
    const row = this.sql
      .exec<{ data: string }>(
        "SELECT data FROM items WHERE k=? AND until>?",
        key,
        Date.now(),
      )
      .toArray()[0];
    return row ? JSON.parse(row.data) : undefined;
  }
  private put(key: string, value: unknown, until: number) {
    this.sql.exec(
      "INSERT OR REPLACE INTO items VALUES (?,?,?)",
      key,
      JSON.stringify(value),
      until,
    );
  }
  private remove(key: string) {
    this.sql.exec("DELETE FROM items WHERE k=?", key);
  }
  private schedule() {
    const next = this.sql
      .exec<{ due: number | null }>("SELECT min(until) AS due FROM items")
      .one().due;
    if (next !== null) this.ctx.waitUntil(this.ctx.storage.setAlarm(next));
  }
  private limit(key: string, max: number) {
    const bucket = this.get<{ count: number; end: number }>("limit:" + key) ?? {
      count: 0,
      end: Date.now() + minute,
    };
    if (bucket.count >= max) fail("RATE_LIMITED");
    bucket.count++;
    this.put("limit:" + key, bucket, bucket.end);
  }
  async fetch(req: Request) {
    try {
      const url = new URL(req.url);
      if (req.method === "GET" && url.pathname === "/api/v1/health/ready") {
        this.sql.exec("SELECT 1").one();
        return json({ status: "ok" });
      }
      if (!url.pathname.startsWith("/api/v1/") || url.search)
        fail("ROOM_UNAVAILABLE");
      const path = url.pathname.slice(8);
      const rid = path.match(/^rooms\/(r_[0-9a-f]{32})(?:\/|$)/)?.[1] ?? "";
      const op =
        routes[req.method + " " + (rid ? path.replace(rid, ":id") : path)];
      if (!op || path.includes(":")) fail("ROOM_UNAVAILABLE");
      const post = req.method === "POST";
      const key = req.headers.get("Idempotency-Key")?.toLowerCase() ?? "";
      if (post && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(key))
        fail();
      if (post && Number(req.headers.get("Content-Length")) > 4096)
        fail("TOO_LARGE");
      const input = post ? await parse(req, op) : {};
      const raw = req.headers
        .get("Cookie")
        ?.match(/(?:^|;\s*)__Host-kyra=([0-9a-f]{64})(?:;|$)/)?.[1];
      const token = raw ?? id() + id();
      const [sid, network, hash] = await Promise.all([
        digest(token),
        digest("net:" + req.headers.get("CF-Connecting-IP")),
        post ? digest(JSON.stringify([path, input]), token) : "",
      ]);
      // No awaits between reading the session and committing a mutation.
      const now = Date.now();
      const session = this.get<Session>("s:" + sid);
      if (["session", "create", "join"].includes(op))
        this.limit(op + network, op === "session" ? 180 : 120);
      if (op === "session") {
        let value = session;
        let cookie = "";
        if (!value) {
          cookie = raw ? id() + id() : token;
          value = { end: now + 24 * hour };
          const fresh = raw ? await digest(cookie) : sid;
          this.put("s:" + fresh, value, value.end);
        }
        const room = value.roomId ? this.get<Room>(value.roomId) : undefined;
        return json(
          {
            v: 1,
            roomId: room?.roomId ?? null,
            seat: room?.owners[sid] ?? null,
            idleSeconds: Math.ceil((value.end - now) / 1000),
          },
          200,
          cookie
            ? {
                "Set-Cookie":
                  "__Host-kyra=" +
                  cookie +
                  "; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400",
              }
            : {},
        );
      }
      if (!session) fail("SESSION_EXPIRED");
      this.limit(
        op + sid,
        (
          {
            create: 10,
            join: 30,
            start: 120,
            action: 120,
            stream: 30,
          } as Record<string, number>
        )[op] ?? 300,
      );
      if (post) {
        const { receipt, room } = this.ctx.storage.transactionSync(() =>
          this.commit(
            op,
            rid,
            input,
            sid,
            session,
            "receipt:" + sid + key,
            hash,
            now,
          ),
        );
        if (room) this.publish(room);
        return json(receipt.body, receipt.status);
      }
      const room = this.get<Room>(rid);
      if (!room || !room.owners[sid])
        fail(session.roomId === rid ? "ROOM_EXPIRED" : "ROOM_UNAVAILABLE");
      if (op === "stream") {
        if (
          req.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
          req.headers.get("Sec-WebSocket-Protocol") !== "kyra.v1"
        )
          fail();
        if (this.ctx.getWebSockets(sid).length >= 3) fail("RATE_LIMITED");
        const [client, ws] = Object.values(new WebSocketPair());
        ws.serializeAttachment({ roomId: rid, sid });
        this.ctx.acceptWebSocket(ws, [rid, sid]);
        this.presence(room, ws);
        return new Response(null, {
          status: 101,
          webSocket: client,
          headers: { "Sec-WebSocket-Protocol": "kyra.v1" },
        });
      }
      return json(op === "room" ? publicRoom(room) : mine(room, sid));
    } catch (e) {
      return reject(e);
    } finally {
      this.schedule();
    }
  }

  private commit(
    op: string,
    rid: string,
    input: Input,
    sid: string,
    session: Session,
    key: string,
    hash: string,
    now: number,
  ): { receipt: Receipt; room?: Room } {
    const cached = this.get<Receipt>(key);
    if (cached) {
      if (hash !== cached.hash) fail("KEY_REUSED");
      return { receipt: cached };
    }
    const membership = op === "create" || op === "join";
    if (op === "join")
      rid = this.get<string>("code:" + input.code) ?? fail("ROOM_UNAVAILABLE");
    if (
      membership &&
      session.roomId &&
      this.get(session.roomId) &&
      session.roomId !== rid
    )
      fail("ROOM_BUSY");
    let room: Room;
    if (op === "create") {
      let code = newCode();
      while (this.get("code:" + code)) code = newCode();
      room = create(code, input.settings!, session.end);
    } else
      room =
        this.get<Room>(rid) ??
        fail(session.roomId === rid ? "ROOM_EXPIRED" : "ROOM_UNAVAILABLE");
    const existing = membership && !!room.owners[sid];
    if (membership) join(room, sid, input.displayName!);
    else command(room, sid, input, this.online(room), now);
    if (!existing) {
      room.revision++;
      room.hardEnd = Math.min(room.hardEnd, session.end);
      room.expiry = Math.min(now + 30 * minute, room.hardEnd);
      session.roomId = room.owners[sid] ? room.roomId : undefined;
      this.put("s:" + sid, session, session.end);
      if (room.members.length) {
        if (
          op === "create" ||
          input.type === "transfer" ||
          input.type === "leave"
        ) {
          this.trackHost(room, this.online(room), now);
        }
        this.put(room.roomId, room, room.expiry);
        this.put("code:" + room.code, room.roomId, room.expiry);
      } else {
        this.remove(room.roomId);
        this.remove("code:" + room.code);
        this.remove("host:" + room.roomId);
      }
    }
    const receipt = {
      hash,
      status: op === "create" ? 201 : 200,
      body: {
        v: 1,
        roomId: room.roomId,
        revision: room.revision,
        ...(membership
          ? { code: room.code, seat: room.owners[sid] }
          : { gameId: room.gameId ?? null, accepted: true }),
      },
    };
    this.put(key, receipt, Math.min(now + hour, session.end));
    return { receipt, room: existing ? undefined : room };
  }

  private sockets(room: Room) {
    return this.ctx
      .getWebSockets(room.roomId)
      .filter((ws) => ws.readyState === WebSocket.OPEN);
  }
  private online(room: Room) {
    const seats = this.sockets(room)
      .map((ws) => room.owners[ws.deserializeAttachment().sid])
      .filter(Boolean);
    return [...new Set(seats)].sort((a, b) => a - b);
  }
  private publish(room: Room, only?: WebSocket) {
    const onlineSeats = this.online(room);
    for (const ws of this.sockets(room)) {
      const { sid } = ws.deserializeAttachment() as SocketInfo;
      try {
        if (!room.owners[sid]) {
          ws.close(4403);
          continue;
        }
        const send = (type: string, data: unknown) =>
          ws.send(JSON.stringify({ v: 1, type, data }));
        if (!only || only === ws) {
          send("room.snapshot", publicRoom(room));
          send("self.snapshot", mine(room, sid));
        }
        send("presence.snapshot", { roomId: room.roomId, onlineSeats });
      } catch {
        ws.close(1013);
      }
    }
  }
  private trackHost(room: Room, seats: number[], now: number) {
    const key = "host:" + room.roomId;
    if (seats.includes(room.hostSeat)) {
      delete room.absentUntil;
      this.remove(key);
    } else if (!room.absentUntil) {
      room.absentUntil = now + minute;
      this.put(key, true, Math.min(room.absentUntil, room.expiry));
    }
  }
  private presence(room: Room, only?: WebSocket) {
    const seats = this.online(room),
      now = Date.now();
    this.trackHost(room, seats, now);
    if (seats.length && room.absentUntil && room.absentUntil <= now) {
      room.hostSeat = seats[0];
      room.revision++;
      delete room.absentUntil;
      this.remove("host:" + room.roomId);
      only = undefined;
    }
    this.put(room.roomId, room, room.expiry);
    this.publish(room, only);
  }
  webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    const { sid, roomId } = ws.deserializeAttachment() as SocketInfo;
    const room = this.get<Room>(roomId);
    if (!room || !room.owners[sid]) return ws.close(room ? 4403 : 4410);
    if (typeof msg !== "string" || msg.length > 128) return ws.close(1008);
    try {
      const ping = JSON.parse(msg);
      if (
        ping.v !== 1 ||
        ping.type !== "ping" ||
        Object.keys(ping).length !== 2
      )
        throw Error();
      ws.send('{"v":1,"type":"pong"}');
    } catch {
      ws.close(1008);
    }
  }
  webSocketClose(ws: WebSocket) {
    const { roomId } = ws.deserializeAttachment() as SocketInfo;
    const room = this.get<Room>(roomId);
    if (room) {
      this.presence(room, ws);
      this.schedule();
    }
  }
  webSocketError(ws: WebSocket) {
    this.webSocketClose(ws);
  }
  alarm() {
    const now = Date.now();
    const due = this.sql
      .exec<{ k: string }>(
        "SELECT k FROM items WHERE until<=? ORDER BY until LIMIT 500",
        now,
      )
      .toArray();
    for (const { k } of due) {
      this.remove(k);
      if (k.startsWith("r_")) {
        for (const ws of this.ctx.getWebSockets(k)) {
          try {
            ws.send(
              JSON.stringify({
                v: 1,
                type: "room.closed",
                data: { reason: "ROOM_EXPIRED" },
              }),
            );
            ws.close(4410);
          } catch {
            /* already disconnected */
          }
        }
      } else if (k.startsWith("host:")) {
        const room = this.get<Room>(k.slice(5));
        if (room) this.presence(room);
      }
    }
    this.schedule();
  }
}
