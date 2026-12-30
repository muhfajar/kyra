import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import packTools from "../apps/client/scripts/packs.cjs";
import assert from "node:assert/strict";
import {
  active,
  apply,
  start,
  selfView,
  publicView,
} from "../apps/client/src/local/engine.ts";
const fixtures = JSON.parse(
  readFileSync("fixtures/rules-v1/traces.json", "utf8"),
);
const { cases, ...base } = fixtures;
const traces = cases.map((c) => ({
  ...base,
  ...c,
  commands: c.steps.map((s) => s.command),
}));
assert.doesNotMatch(
  readFileSync("apps/client/src/local/engine.ts", "utf8"),
  /\b(import|fetch|WebSocket|localStorage|indexedDB|Date|random)\b/,
);
assert.equal(start({ ...base, order: [1, 1, 3, 4, 5, 6] }).ok, false);
assert.equal(start({ ...base, seats: [1, 2] }).code, "PLAYER_COUNT");
function freeze(v) {
  if (v && typeof v === "object") {
    Object.freeze(v);
    Object.values(v).forEach(freeze);
  }
  return v;
}
const packs = packTools.checkPacks();
for (const [locale, pairs] of Object.entries(packs)) {
  for (const words of pairs) {
    const game = start({ ...base, words });
    assert.ok(game.ok, "invalid " + locale + " deal");
    const actual = base.seats.map((s) => selfView(game.state, s).card);
    for (const card of actual)
      assert.equal(
        card.word,
        card.role === "mrWhite" ? null : words[card.role],
      );
  }
}
function generate(seed) {
  let x = seed;
  function draw(n) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x % n;
  }
  const seats = Array.from({ length: 6 + (seed % 7) }, (_, i) => i + 1),
    order = [...seats];
  for (let i = order.length - 1; i > 0; i--) {
    const j = draw(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const locale = seed % 4 < 2 ? "en" : "id";
  const pack = packs[locale];
  const trace = {
    id: "seed-" + seed,
    seats,
    order,
    white: seed % 2 === 0,
    host: 1,
    words: pack[draw(pack.length)],
    commands: [],
  };
  let state = start(trace).state;
  function send(cmd) {
    trace.commands.push(cmd);
    state = apply(state, 1, cmd).state;
  }
  while (!state.board.winner) {
    assert.ok(trace.commands.length < 1200);
    const b = state.board;
    if (b.turnSeat) {
      send({ kind: "clue", actor: 0, text: "bad" });
      send({
        kind: "clue",
        actor: b.turnSeat,
        text: ["", "a\u202e", "x".repeat(81), "\n"][draw(4)],
      });
      send({ kind: "clue", actor: b.turnSeat, text: "  Cafe\u0301 🌙  " });
    } else if (b.phase === "discussion") {
      send({ kind: "advance", actor: 2 });
      send({ kind: "advance", actor: 1 });
    } else if (b.ballot) {
      const voters = active(state);
      const target = b.ballot.candidates[draw(b.ballot.candidates.length)];
      for (const actor of voters) {
        send({ kind: "vote", actor, target: actor });
        const options = b.ballot.candidates.filter((t) => t !== actor);
        send({
          kind: "vote",
          actor,
          target: actor === target ? options[0] : target,
        });
      }
    } else {
      const actor = b.reveals.at(-1).seat;
      send({ kind: "guess", actor, text: " " });
      send(
        draw(2)
          ? { kind: "passGuess", actor }
          : {
              kind: "guess",
              actor,
              text: "  " + trace.words.civilian.toUpperCase() + "  ",
            },
      );
    }
  }
  send({ kind: "advance", actor: 1 });
  return trace;
}
for (let seed = 1; seed <= 112; seed++) traces.push(generate(seed));
const dir = mkdtempSync(join(tmpdir(), "kyra-parity-"));
try {
  writeFileSync(join(dir, "input.json"), JSON.stringify(traces));
  execFileSync(
    "go",
    [
      "test",
      "./internal/undercover",
      "-count=1",
      "-run",
      "TestGoldenTraces|TestParityExport",
    ],
    {
      cwd: "services/api",
      env: { ...process.env, KYRA_PARITY_DIR: dir },
      stdio: "inherit",
    },
  );
  const lines = readFileSync(join(dir, "go.jsonl"), "utf8").trim().split("\n");
  let i = 0,
    testedTie = false;
  function match(actual, expected, where) {
    assert.deepStrictEqual(actual, expected, where);
  }
  for (const trace of traces) {
    let state = start(trace).state;
    if (trace.roles)
      assert.deepEqual(
        trace.seats.map((s) => state.cards[s].role),
        trace.roles,
      );
    for (let j = 0; j <= trace.commands.length; j++) {
      const where = trace.id + " step " + j;
      const out = j
        ? apply(freeze(state), trace.host, trace.commands[j - 1])
        : { ok: true, state, effects: [] };
      if (!out.ok) assert.equal(out.state, state, where);
      state = out.state;
      const b = publicView(state);
      const actual = {
        board: b,
        views: trace.seats.map((s) => selfView(state, s)),
        answer: state.answer,
        votes: state.votes,
        error: out.code ?? "",
        effects: out.effects,
      };
      const go = JSON.parse(lines[i++]);
      match(actual, go, where);
      if (i === 1)
        assert.throws(
          () => match({ ...actual, views: [] }, go, where),
          /step 0/,
        );
      if (!testedTie && b.phase === "revote") {
        // A broken first tie that skips the revote must identify the offending step.
        const mutated = {
          ...actual,
          board: { ...b, phase: "clues", round: b.round + 1, ballot: null },
        };
        assert.throws(
          () => match(mutated, go, where),
          (error) => error.message.includes(where),
        );
        testedTie = true;
      }
      if (trace.steps && j) {
        const step = trace.steps[j - 1];
        match(
          {
            phase: b.phase,
            round: b.round,
            turn: b.turnSeat,
            clues: b.clues.map((c) => c.text),
            active: active(state),
            voters: Object.keys(state.votes).map(Number),
            candidates: b.ballot?.candidates ?? [],
            reveals: b.reveals,
            winner: b.winner,
          },
          step.expect,
          where,
        );
        match(actual.effects, step.effects, where);
        match(actual.error, step.error, where);
      }
    }
  }
  assert.ok(testedTie);
  assert.equal(i, lines.length);
  console.log(
    "PASS Go and TypeScript parity:",
    traces.length,
    "traces,",
    i,
    "checkpoints",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
