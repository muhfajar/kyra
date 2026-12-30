export type Locale = "id" | "en";
export type Role = "civilian" | "undercover" | "mrWhite";
export type GameState = {
  endedAt?: string;
  id: string;
  phase: "clues" | "discussion" | "vote" | "revote" | "guess" | "finished";
  round: number;
  turnSeat: number | null;
  clues: { seat: number; text: string }[];
  reveals: { seat: number; role: Role; round: number }[];
  ballot: null | { candidates: number[]; cast: number; required: number };
  winner: Role | null;
};
export type Action =
  | { type: "clue" | "guess"; text: string }
  | { type: "transfer" | "vote"; targetSeat: number }
  | { type: "passGuess" | "advance" | "leave" };
export type Room = {
  roomId: string;
  revision: number;
  code: string;
  hostSeat: number;
  expiresAt: string;
  settings: { wordLocale: Locale; mrWhite: boolean; categories?: string[] };
  members: { seat: number; displayName: string; active: boolean }[];
  game: null | GameState;
};
export type Mine = {
  roomId: string;
  revision: number;
  seat: number;
  hasVoted: boolean;
  canGuess: boolean;
  card: null | {
    role: "civilian" | "undercover" | "mrWhite";
    word: string | null;
  };
};
export type Pair = { room: Room; me: Mine };
export class ApiError extends Error {}
export async function post<T>(path: string, payload: object): Promise<T> {
  const key = crypto.randomUUID();
  for (let i = 0; ; i++) {
    try {
      const r = await fetch("/api/v1/" + path, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(6500),
      });
      if (r.status === 503 && !i) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      const body = await r.json();
      if (!r.ok) throw new ApiError(body.error.code);
      return body;
    } catch (e) {
      if (i || e instanceof ApiError) throw e;
    }
  }
}
export function subscribe(
  id: string,
  update: (p: Pair | null) => void,
  end: (expired: boolean) => void,
  presence: (seats: number[]) => void,
  exhausted: () => void,
) {
  let stopped = false,
    socket: WebSocket,
    attempt = 0;
  let retry: ReturnType<typeof setTimeout>,
    heartbeat: ReturnType<typeof setInterval>,
    expiry: ReturnType<typeof setTimeout>;
  const disconnect = () => {
    update(null);
    socket?.close();
  };
  if (typeof window !== "undefined")
    window.addEventListener("offline", disconnect);
  const connect = () => {
    const ws = (socket = new WebSocket(
      location.origin.replace(/^http/, "ws") +
        "/api/v1/rooms/" +
        id +
        "/stream",
      "kyra.v1",
    ));
    let room: Room | undefined;
    let last = 0;
    let heard = Date.now();
    const watch = setTimeout(() => ws.close(), 10000);
    ws.onopen = () => {
      heartbeat = setInterval(() => {
        if (Date.now() - heard > 35000) {
          ws.close();
          return;
        }
        if (ws.readyState === 1)
          ws.send(JSON.stringify({ v: 1, type: "ping" }));
      }, 15000);
    };
    ws.onmessage = ({ data }) => {
      if (stopped || ws !== socket) return;
      heard = Date.now();
      const frame = JSON.parse(data);
      if (frame.v !== 1 || frame.data?.roomId !== id) return;
      if (frame.type === "presence.snapshot") presence(frame.data.onlineSeats);
      if (frame.type === "room.snapshot") room = frame.data;
      if (
        frame.type === "self.snapshot" &&
        room &&
        room.revision === frame.data.revision &&
        room.revision > last
      ) {
        clearTimeout(watch);
        clearTimeout(expiry);
        last = room.revision;
        attempt = 0;
        update({ room, me: frame.data });
        expiry = setTimeout(
          () => {
            update(null);
            ws.close();
          },
          Math.max(1000, Date.parse(room.expiresAt) - Date.now()),
        );
      }
    };
    ws.onclose = async ({ code }) => {
      clearTimeout(watch);
      clearInterval(heartbeat);
      clearTimeout(expiry);
      if (stopped) return;
      update(null);
      if ([4401, 4403, 4410].includes(code)) {
        end(code === 4401);
        return;
      }
      // Failed upgrades hide the HTTP status. A member-only read distinguishes terminal loss from restart.
      if (!last && code === 1006) {
        try {
          const res = await fetch("/api/v1/rooms/" + id, {
            cache: "no-store",
            signal: AbortSignal.timeout(4000),
          });
          if (stopped) return;
          if ([401, 403, 404, 410].includes(res.status)) {
            end(res.status === 401);
            return;
          }
        } catch {}
        if (stopped) return;
      }
      if (attempt >= 8) {
        exhausted();
        return;
      }
      retry = setTimeout(
        connect,
        Math.random() * Math.min(15000, 500 * 2 ** attempt++),
      );
    };
  };
  connect();
  return () => {
    stopped = true;
    if (typeof window !== "undefined")
      window.removeEventListener("offline", disconnect);
    clearInterval(heartbeat);
    clearTimeout(retry);
    clearTimeout(expiry);
    socket.close();
  };
}

// A concurrent vote can advance revision without changing the ballot. Retry only
// on two matching reads of that same ballot, never on a new round or revote.
export async function command(pair: Pair, action: Action) {
  const path = "rooms/" + pair.room.roomId;
  let revision = pair.room.revision;
  for (let attempt = 0; ; attempt++) {
    try {
      return await post(path + "/actions", {
        ...action,
        expectedRevision: revision,
      });
    } catch (e) {
      if (
        !(e instanceof ApiError) ||
        e.message !== "STALE_REVISION" ||
        action.type !== "vote" ||
        attempt >= 11
      )
        throw e;
      // Up to eleven peers can advance the same ballot. Spread competing retries.
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 120));
      const [pub, own] = await Promise.all(
        ["", "/self"].map((suffix) =>
          fetch("/api/v1/" + path + suffix, {
            cache: "no-store",
            signal: AbortSignal.timeout(4000),
          }),
        ),
      );
      if (!pub.ok || !own.ok) throw e;
      const room: Room = await pub.json(),
        me: Mine = await own.json();
      const game = room.game,
        old = pair.room.game;
      if (
        !game ||
        !old ||
        room.revision !== me.revision ||
        me.seat !== pair.me.seat ||
        game.id !== old.id ||
        game.round !== old.round ||
        game.phase !== old.phase ||
        !game.ballot?.candidates.includes(action.targetSeat) ||
        me.hasVoted
      )
        throw e;
      revision = room.revision;
    }
  }
}
