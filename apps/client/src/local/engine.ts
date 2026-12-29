// Rules v1. No transport, clock, entropy or storage in the reducer.
export type Role = "civilian" | "undercover" | "mrWhite";
export type Card = { role: Role; word: string | null };
export type Deal = {
  seats: number[];
  order: number[];
  white: boolean;
  words: { civilian: string; undercover: string };
};
export type Command =
  | { kind: "clue" | "guess"; actor: number; text: string }
  | { kind: "vote"; actor: number; target: number }
  | { kind: "advance" | "passGuess"; actor: number };
export type Board = {
  phase: "clues" | "discussion" | "vote" | "revote" | "guess" | "finished";
  round: number;
  turnSeat: number | null;
  clues: { seat: number; text: string }[];
  ballot: { candidates: number[]; cast: number; required: number } | null;
  reveals: { seat: number; role: Role; round: number }[];
  winner: Role | null;
};
export type State = {
  board: Board;
  cards: Record<number, Card>;
  votes: Record<number, number>;
  answer: string;
};
type Effect = "eliminated" | "roundStarted" | "phaseChanged" | "finished";
type RuleError =
  | "INVALID_INPUT"
  | "INVALID_PHASE"
  | "FORBIDDEN"
  | "INVALID_CLUE"
  | "INVALID_GUESS"
  | "INVALID_TARGET"
  | "ALREADY_ACTED";
type Result =
  | { ok: true; state: State; effects: Effect[] }
  | { ok: false; state: State; code: RuleError; effects: [] };
export function clean(raw: string, limit: number) {
  const text = raw.normalize("NFC").replace(/^ +| +$/g, "");
  return /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(
    text,
  ) || Array.from(text).length > limit
    ? ""
    : text;
}
export function compare(text: string) {
  return text
    .normalize("NFC")
    .replace(/^ +| +$/g, "")
    .replace(/ +/g, " ")
    .replace(/[A-Z]/g, (c) => c.toLowerCase());
}
export function start({
  seats,
  order,
  white,
  words,
}: Deal):
  | { ok: true; state: State }
  | { ok: false; code: "INVALID_INPUT" | "PLAYER_COUNT" } {
  const n = seats.length;
  if (n < 6 || n > 12) return { ok: false, code: "PLAYER_COUNT" };
  if (
    order.length !== n ||
    new Set(order).size !== n ||
    seats.some(
      (s, i) =>
        !Number.isSafeInteger(s) ||
        s <= 0 ||
        (i > 0 && s <= seats[i - 1]) ||
        !order.includes(s),
    ) ||
    !clean(words.civilian, 64) ||
    !clean(words.undercover, 64) ||
    compare(words.civilian) === compare(words.undercover)
  )
    return { ok: false, code: "INVALID_INPUT" };
  const cards: State["cards"] = {};
  const spies = n >= 9 ? 2 : 1;
  order.forEach((seat, i) => {
    const role =
      i < spies ? "undercover" : white && i === spies ? "mrWhite" : "civilian";
    cards[seat] = { role, word: role === "mrWhite" ? null : words[role] };
  });
  return {
    ok: true,
    state: {
      board: {
        phase: "clues",
        round: 1,
        turnSeat: seats[0],
        clues: [],
        ballot: null,
        reveals: [],
        winner: null,
      },
      cards,
      votes: {},
      answer: words.civilian,
    },
  };
}
export function active(state: State) {
  return Object.keys(state.cards)
    .map(Number)
    .sort((a, b) => a - b);
}
export function publicView(state: State) {
  return state.board;
}
export function selfView(state: State, seat: number) {
  return {
    seat,
    card: state.cards[seat] ?? null,
    hasVoted: Object.hasOwn(state.votes, seat),
    canGuess:
      state.board.phase === "guess" &&
      state.board.reveals.at(-1)?.seat === seat,
  };
}
export function apply(prev: State, host: number, c: Command): Result {
  const fail = (code: RuleError): Result => ({
    ok: false,
    state: prev,
    code,
    effects: [],
  });
  const board = { ...prev.board };
  const state = { ...prev, board };
  const effects: Effect[] = [];
  const seats = active(prev);
  function finish(winner: Role) {
    board.phase = "finished";
    board.winner = winner;
    board.clues = [];
    state.cards = {};
    state.answer = "";
    state.votes = {};
    effects.push("finished");
  }
  function next() {
    board.phase = "clues";
    board.round++;
    board.clues = [];
    board.turnSeat = active(state)[0];
    effects.push("roundStarted");
  }
  function resolve() {
    const roles = Object.values(state.cards).map((c) => c.role);
    const others = roles.filter((r) => r !== "civilian").length;
    if (!others) finish("civilian");
    else if (others * 2 < roles.length) next();
    else finish(roles.includes("undercover") ? "undercover" : "mrWhite");
  }
  switch (c.kind) {
    case "clue": {
      if (board.phase !== "clues") return fail("INVALID_PHASE");
      if (board.turnSeat !== c.actor) return fail("FORBIDDEN");
      const text = clean(c.text, 80);
      if (!text) return fail("INVALID_CLUE");
      board.clues = [...board.clues, { seat: c.actor, text }];
      board.turnSeat = seats[board.clues.length] ?? null;
      if (board.turnSeat === null) {
        board.phase = "discussion";
        effects.push("phaseChanged");
      }
      break;
    }
    case "advance": {
      if (board.phase !== "discussion") return fail("INVALID_PHASE");
      if (host !== c.actor) return fail("FORBIDDEN");
      board.phase = "vote";
      board.ballot = { candidates: seats, cast: 0, required: seats.length };
      effects.push("phaseChanged");
      break;
    }
    case "vote": {
      const ballot = board.ballot;
      if (!ballot) return fail("INVALID_PHASE");
      if (!seats.includes(c.actor)) return fail("FORBIDDEN");
      if (selfView(prev, c.actor).hasVoted) return fail("ALREADY_ACTED");
      if (c.actor === c.target || !ballot.candidates.includes(c.target))
        return fail("INVALID_TARGET");
      state.votes = { ...state.votes, [c.actor]: c.target };
      if (ballot.cast + 1 < ballot.required) {
        board.ballot = { ...ballot, cast: ballot.cast + 1 };
        break;
      }
      const votes = Object.values(state.votes);
      const counts = ballot.candidates.map(
        (s) => votes.filter((v) => v === s).length,
      );
      const high = Math.max(...counts);
      const leaders = ballot.candidates.filter((_, i) => counts[i] === high);
      state.votes = {};
      board.ballot = null;
      if (leaders.length > 1) {
        if (board.phase === "vote") {
          board.phase = "revote";
          board.ballot = {
            candidates: leaders,
            cast: 0,
            required: seats.length,
          };
          effects.push("phaseChanged");
        } else next();
        break;
      }
      const seat = leaders[0],
        role = state.cards[seat].role;
      state.cards = { ...prev.cards };
      delete state.cards[seat];
      board.reveals = [...board.reveals, { seat, role, round: board.round }];
      effects.push("eliminated");
      if (role === "mrWhite") {
        board.phase = "guess";
        effects.push("phaseChanged");
      } else resolve();
      break;
    }
    case "guess":
    case "passGuess": {
      if (board.phase !== "guess") return fail("INVALID_PHASE");
      if (!selfView(prev, c.actor).canGuess) return fail("FORBIDDEN");
      if (c.kind === "guess") {
        const text = clean(c.text, 64);
        if (!text) return fail("INVALID_GUESS");
        if (compare(text) === compare(state.answer)) {
          finish("mrWhite");
          break;
        }
      }
      resolve();
      break;
    }
    default:
      return fail("INVALID_INPUT");
  }
  return { ok: true, state, effects };
}
