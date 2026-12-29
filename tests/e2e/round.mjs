import assert from "node:assert/strict";
import { validate } from "../contracts.mjs";

const clues = ["Waves", "Heat", "Sand", "Travel", "Sun", "Water"];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function read(client, path) {
  const response = await client.get("/api/v1/" + path);
  assert.equal(response.status(), 200);
  return response.json();
}
async function waitUntil(check) {
  for (let i = 0; i < 160; i++) {
    if (await check()) return;
    await sleep(50);
  }
  throw Error("Timed out waiting for a committed game transition");
}
export async function automate(players, path, origin, alive) {
  // Test-only participants use their own session and public facts. Never inspect other cards.
  while (alive()) {
    await sleep(500);
    if (!alive()) return;
    const room = await read(players[0], path);
    const g = room.game;
    if (!g) continue;
    if (g.phase === "finished") return;
    for (const [i, client] of players.entries()) {
      const seat = i + 3;
      if (!room.members.find((m) => m.seat === seat)?.active) continue;
      let intent;
      if (g.turnSeat === seat) {
        const words =
          room.settings.wordLocale === "id"
            ? ["Pasir", "Panas", "Liburan", "Kering", "Kuning", "Jauh"]
            : ["Sand", "Heat", "Holiday", "Dry", "Yellow", "Far"];
        intent = {
          type: "clue",
          text: words[(i + g.round - 1) % words.length],
        };
      }
      if (g.ballot) {
        const me = await read(client, path + "/self");
        if (me.hasVoted) continue;
        const targets = g.ballot.candidates.filter((n) => n !== seat);
        if (targets.length)
          intent = {
            type: "vote",
            targetSeat: targets.includes(2) ? 2 : targets[0],
          };
      }
      if (!intent) continue;
      const res = await client.post("/api/v1/" + path + "/actions", {
        headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
        data: { ...intent, expectedRevision: room.revision },
      });
      if (![200, 409].includes(res.status()))
        throw Error("Demo participant could not act");
      break;
    }
  }
}

export async function play({ a, b, bots, path, post, white = false }) {
  const browsers = [a, b];
  const current = (w) =>
    w.frames.findLast((f) => f.type === "room.snapshot").data;
  const sync = async () => {
    const room = await read(bots[0], path);
    await waitUntil(() =>
      browsers.every(
        (w) =>
          current(w).revision === room.revision &&
          w.frames.findLast((f) => f.type === "self.snapshot").data.revision ===
            room.revision,
      ),
    );
    return room;
  };
  const action = async (client, command, status = 200) => {
    const room = await read(client, path);
    return post(
      client,
      path + "/actions",
      { ...command, expectedRevision: room.revision },
      undefined,
      status,
    );
  };
  const enter = async (w, id, text) => {
    await w.page.bringToFront();
    await w.el(id + "-text").fill(text);
    const response = w.page.waitForResponse((r) =>
      r.url().endsWith("/actions"),
    );
    await w.el(id).click();
    assert.equal((await response).status(), 200);
  };
  const click = async (w, id) => {
    await w.page.bringToFront();
    const response = w.page.waitForResponse((r) =>
      r.url().endsWith("/actions"),
    );
    await w.el(id).click();
    assert.equal((await response).status(), 200);
    await sync();
  };
  for (const w of browsers) await w.el("table").click();
  if (!white) {
    await a.el("transfer").click();
    await a.el("host-2").click();
    await click(a, "confirm-transfer");
    assert.equal(current(b).hostSeat, 2);
    await b.el("transfer").click();
    await b.el("host-1").click();
    await click(b, "confirm-transfer");
    await action(bots[0], { type: "clue", text: "invalid" }, 403);
    await action(bots[0], { type: "clue", text: "invalid", actor: 1 }, 400);
  }
  async function discuss() {
    await enter(a, "clue", clues[0]);
    await enter(b, "clue", clues[1]);
    for (const [i, c] of bots.entries())
      await action(c, { type: "clue", text: clues[i + 2] });
    await sync();
    await a.el("advance").waitFor();
    await a.shot("discussion");
    await action(bots[1], { type: "advance" }, 403);
    await click(a, "advance");
  }
  const ballot = async (targets) => {
    for (const [i, w] of browsers.entries()) {
      await w.el("vote-" + targets[i]).click();
      await click(w, "lock-vote");
      await w.el("voted").waitFor();
    }
    for (const [i, c] of bots.entries())
      await action(c, { type: "vote", targetSeat: targets[i + 2] });
    await sync();
  };
  await discuss();
  if (!white) {
    await action(bots[0], { type: "vote", targetSeat: 3 }, 422);
    await ballot([2, 1, 1, 2, 1, 2]);
    assert.equal(current(a).game.phase, "revote");
    await a.page.locator("[data-testid=tie] svg").waitFor();
    await a.page.locator("[data-testid=tie][data-settled=true]").waitFor();
    await a.shot("revote");
    await action(bots[1], { type: "vote", targetSeat: 3 }, 422);
    await ballot([2, 1, 1, 2, 1, 2]);
    assert.equal(current(a).game.round, 2);
    assert.equal(current(a).game.reveals.length, 0);
    await discuss();
    await ballot([2, 1, 2, 2, 2, 2]);
  } else {
    await ballot([2, 1, 1, 1, 1, 1]);
    assert.equal(current(a).game.phase, "guess");
    await action(bots[0], { type: "guess", text: "canary" }, 403);
    await a.page.reload();
    await a.el("guess-text").waitFor();
    assert.equal(await b.el("guess-text").count(), 0);
    await enter(a, "guess", "  PANTAI  ");
    await sync();
  }
  for (const w of browsers) {
    await w.el("result").waitFor();
    await w.page.waitForFunction(
      ({ id, winner }) =>
        new Promise((resolve) => {
          const open = indexedDB.open("kyra", 1);
          open.onsuccess = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains("results")) {
              db.close();
              resolve(false);
              return;
            }
            const req = db
              .transaction("results")
              .objectStore("results")
              .get(id);
            req.onsuccess = () =>
              resolve(
                req.result?.mode === "online" &&
                  req.result.winner === winner &&
                  Object.keys(req.result).length === 9,
              );
            db.close();
          };
        }),
      current(w).game,
      { timeout: 5000 },
    );
    assert.equal(current(w).game.winner, white ? "mrWhite" : "civilian");
    assert.equal(await w.el("my-card").count(), 0);
    for (const frame of w.frames) {
      const check = {
        "room.snapshot": validate.PublicFrame,
        "self.snapshot": validate.SelfFrame,
        "presence.snapshot": validate.Presence,
        pong: validate.Pong,
      }[frame.type];
      assert.ok(check?.(frame), JSON.stringify(check?.errors));
      if (frame.type !== "self.snapshot")
        assert.doesNotMatch(
          JSON.stringify(frame),
          /Pantai|Gurun|PANTAI|targetSeat|votes|canary/,
        );
    }
    assert.deepEqual(w.errors, []);
  }
  await a.page.locator("[data-testid=stars] svg").waitFor();
  await a.page.locator("[data-testid=stars][data-settled=true]").waitFor();
  await a.shot(white ? "white-win" : "result");
  for (const client of [a.context.request, b.context.request, ...bots]) {
    const mine = await read(client, path + "/self");
    assert.equal(mine.card, null);
    assert.equal(mine.hasVoted, false);
  }
  await action(bots[0], { type: "advance" }, 409);
  await a.el("leave").click();
  await a.el("name").waitFor();
  console.log(
    "PASS full online game",
    white
      ? "White elimination, reload and correct guess"
      : "host transfer, two ties, next round and civilian win",
  );
}
