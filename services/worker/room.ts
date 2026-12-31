import {
  start,
  apply,
  selfView,
  type State,
} from "../../apps/client/src/local/engine";
import {
  id,
  alphabet,
  packs,
  fail,
  type Input,
  type Settings,
} from "./protocol";

export const minute = 60000;
type Member = { seat: number; displayName: string; active: boolean };
export type Room = {
  roomId: string;
  code: string;
  hostSeat: number;
  revision: number;
  settings: Settings;
  members: Member[];
  owners: Record<string, number>;
  lastSeat: number;
  hardEnd: number;
  expiry: number;
  absentUntil?: number;
  state?: State;
  gameId?: string;
  endedAt?: string;
};
function draw(n: number) {
  const limit = Math.floor(2 ** 32 / n) * n;
  let x: number;
  do {
    x = crypto.getRandomValues(new Uint32Array(1))[0];
  } while (x >= limit);
  return x % n;
}
export const newCode = () =>
  Array.from({ length: 6 }, () => alphabet[draw(alphabet.length)]).join("");
export function create(
  code: string,
  settings: Settings,
  hardEnd: number,
): Room {
  return {
    roomId: "r_" + id(),
    code,
    settings,
    hardEnd,
    expiry: 0,
    hostSeat: 1,
    revision: 0,
    members: [],
    owners: {},
    lastSeat: 0,
  };
}
export function publicRoom(r: Room) {
  const { roomId, code, revision, hostSeat, settings, members } = r;
  return {
    v: 1,
    roomId,
    code,
    revision,
    hostSeat,
    settings,
    members,
    expiresAt: new Date(r.expiry).toISOString(),
    game: r.state
      ? { id: r.gameId, rulesVersion: 1, ...r.state.board, endedAt: r.endedAt }
      : null,
  };
}
export function mine(r: Room, sid: string) {
  const seat = r.owners[sid];
  if (!seat) fail("ROOM_UNAVAILABLE");
  return {
    v: 1,
    roomId: r.roomId,
    revision: r.revision,
    ...(r.state
      ? selfView(r.state, seat)
      : { seat, card: null, hasVoted: false, canGuess: false }),
  };
}
export function join(r: Room, sid: string, displayName: string) {
  if (r.state) fail("GAME_STARTED");
  if (r.owners[sid]) return;
  if (r.members.length >= 12) fail("ROOM_FULL");
  const key = (s: string) => s.toLowerCase().replace(/\s+/gu, " ");
  if (r.members.some((m) => key(m.displayName) === key(displayName)))
    fail("NAME_TAKEN");
  const seat = ++r.lastSeat;
  r.owners[sid] = seat;
  r.members.push({ seat, displayName, active: true });
}
export function command(
  r: Room,
  sid: string,
  input: Input,
  online: number[],
  now: number,
) {
  const actor = r.owners[sid];
  if (!actor) fail("ROOM_UNAVAILABLE");
  const { expectedRevision, type, targetSeat: target, text } = input;
  if (!type && actor !== r.hostSeat) fail("FORBIDDEN");
  if (expectedRevision !== r.revision) fail("STALE_REVISION", r.revision);
  if (!type) {
    if (r.state) fail("GAME_STARTED");
    const seats = r.members.map((m) => m.seat),
      order = seats.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = draw(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    const { wordLocale, mrWhite, categories } = r.settings;
    const catalog = packs[wordLocale];
    const pool = (categories ?? Object.keys(catalog)).flatMap(
      (key) => catalog[key],
    );
    const result = start({
      seats,
      order,
      white: mrWhite,
      words: pool[draw(pool.length)],
    });
    if (!result.ok) fail(result.code);
    r.state = result.state;
    r.gameId = "g_" + id();
  } else if (type === "transfer") {
    if (r.hostSeat !== actor) fail("FORBIDDEN");
    if (!target || target === actor || !online.includes(target))
      fail("INVALID_TARGET");
    r.hostSeat = target;
    delete r.absentUntil;
  } else if (type === "leave") {
    if (r.state && r.state.board.phase !== "finished") fail("INVALID_PHASE");
    delete r.owners[sid];
    r.members = r.members.filter((m) => m.seat !== actor);
    if (actor === r.hostSeat && r.members.length) {
      r.hostSeat = (
        r.members.find((m) => online.includes(m.seat)) ?? r.members[0]
      ).seat;
      delete r.absentUntil;
    }
  } else {
    if (!r.state) fail("INVALID_PHASE");
    const result = apply(
      r.state,
      r.hostSeat,
      type === "vote"
        ? { kind: type, actor, target: target! }
        : type === "clue" || type === "guess"
          ? { kind: type, actor, text: text! }
          : { kind: type, actor },
    );
    if (!result.ok) fail(result.code);
    r.state = result.state;
    if (r.state.board.phase === "finished")
      r.endedAt = new Date(now).toISOString();
    for (const member of r.members)
      member.active = !r.state.board.reveals.some(
        (x) => x.seat === member.seat,
      );
  }
}
