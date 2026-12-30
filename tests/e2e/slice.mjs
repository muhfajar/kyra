import { allowed, chooseCategories, selected } from "./categories.mjs";
import { automate, play } from "./round.mjs";
import { validate } from "../contracts.mjs";
import { createRequire } from "node:module";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const require = createRequire(
  new URL("../../apps/client/package.json", import.meta.url),
);
const { chromium, request } = require("playwright");
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({
  headless: !process.env.HEADED && !process.env.DEMO,
  executablePath:
    process.env.CHROME_BIN || (existsSync(chrome) ? chrome : undefined),
});
const origin = process.env.PUBLIC_ORIGIN;
const options = { baseURL: origin, ignoreHTTPSErrors: true };
const contexts = [];
const shots = ".local/screens";
mkdirSync(shots, { recursive: true });
async function windowFor(tag) {
  const context = await browser.newContext({
    ...options,
    viewport:
      tag === "a" ? { width: 1100, height: 800 } : { width: 390, height: 844 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const frames = [],
    bodies = [],
    errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on("websocket", (ws) =>
    ws.on("framereceived", ({ payload }) => frames.push(JSON.parse(payload))),
  );
  page.on("response", (r) => {
    if (r.url().includes("/api/v1/")) bodies.push(r.json());
  });
  const item = {
    context,
    page,
    frames,
    bodies,
    errors,
    el: (id) => page.getByTestId(id),
    shot: (name) => page.screenshot({ path: shots + "/" + name + ".png" }),
  };
  contexts.push(item);
  await page.goto("/");
  return item;
}
async function post(client, path, data, key = randomUUID(), status = 200) {
  const response = await client.post("/api/v1/" + path, {
    headers: { Origin: origin, "Idempotency-Key": key },
    data,
  });
  const body = await response.json();
  assert.equal(
    response.status(),
    status,
    path + " " + (body.error?.code || ""),
  );
  return body;
}
async function bot() {
  const client = await request.newContext(options);
  await post(client, "sessions", {});
  return client;
}
async function smoke() {
  // Use the normal app and six independent cookie jars. The test coordinator
  // obtains cards only from their respective players' authenticated views.
  const host = await windowFor("a");
  await host.el("create").click();
  await host.el("name").fill("Host");
  await chooseCategories(host.page, "submit", "id");
  await host.el("categories-done").click();
  await host.el("submit").click();
  const code = await host.el("code").innerText();
  const path = "/api/v1/rooms/" + host.frames[0].data.roomId + "/self";
  const players = [host];
  for (let i = 2; i <= 6; i++) {
    const w = await windowFor("b");
    await w.el("join").click();
    await w.el("name").fill("Player " + i);
    await w.el("room-code").fill(code);
    await w.el("submit").click();
    await w.el("code").waitFor();
    assert.deepEqual(
      w.frames.find((f) => f.type === "room.snapshot").data.settings.categories,
      selected,
    );
    assert.equal(
      await w.el("lobby-categories").innerText(),
      await host.el("lobby-categories").innerText(),
    );
    players.push(w);
  }
  await host.el("start").click();
  await host.el("reveal").click();
  const cards = await Promise.all(
    players.map(
      async (w) => (await (await w.context.request.get(path)).json()).card,
    ),
  );
  assert.equal(cards.filter((c) => c.role === "civilian").length, 5);
  assert.equal(cards.filter((c) => c.role === "undercover").length, 1);
  assert.equal(new Set(cards.map((c) => c.word)).size, 2);
  assert.ok(
    allowed("id").some((pair) =>
      cards.every((card) => pair[card.role] === card.word),
    ),
  );
  console.log(
    "PASS host category selection, guest settings, and filtered private deal",
  );
  assert.equal(await host.el("word").innerText(), cards[0].word);
  for (const w of players) await w.el("table").click();
  const spy = cards.findIndex((c) => c.role === "undercover") + 1;
  async function round(eliminated, target) {
    const active = players.filter((_, i) => i + 1 !== eliminated);
    for (const [i, w] of active.entries()) {
      await w
        .el("clue-text")
        .fill(["Holiday", "Outside", "Natural", "Travel", "Sun", "Bright"][i]);
      await w.el("clue").click();
    }
    await host.el("advance").click();
    for (const [i, w] of active.entries()) {
      const own = players.indexOf(w) + 1;
      const choice =
        target === own
          ? players.findIndex((_, j) => j + 1 !== eliminated && j + 1 !== own) +
            1
          : target;
      await w
        .el("vote-count")
        .filter({ hasText: i + " / " + active.length })
        .waitFor();
      await w.el("vote-" + choice).click();
      await w.el("lock-vote").click();
    }
  }
  if (spy !== 1) {
    await round(null, 1);
    await host.el("spectating").waitFor();
    assert.equal(await host.el("my-card").count(), 0);
    await round(1, spy);
  } else await round(null, spy);
  for (const w of players) {
    await w.el("result").waitFor();
    assert.equal(
      w.frames.findLast((f) => f.type === "room.snapshot").data.game.winner,
      "civilian",
    );
    assert.deepEqual(w.errors, []);
  }
  console.log(
    "PASS six browser contexts and full game with production random deal",
  );
}
async function demo(check = false) {
  const a = await windowFor("a"),
    b = await windowFor("b");
  if (!check)
    console.log(
      "Create a room in the first window, join in the second. Four more seats will join automatically.",
    );
  if (check) {
    await a.el("create").click();
    await a.el("name").fill("Host");
    await a.el("submit").click();
  }
  await a.el("code").waitFor({ timeout: check ? 12000 : 0 });
  const code = await a.el("code").innerText();
  if (check) {
    await b.el("join").click();
    await b.el("name").fill("Guest");
    await b.el("room-code").fill(code);
    await b.el("submit").click();
  }
  await b
    .el("count")
    .filter({ hasText: "2 / 12" })
    .waitFor({ timeout: check ? 12000 : 0 });
  assert.equal(await b.el("code").innerText(), code);
  const bots = [];
  for (const displayName of ["Seat 3", "Seat 4", "Seat 5", "Seat 6"]) {
    const c = await bot();
    await post(c, "rooms/join", { code, displayName });
    bots.push(c);
  }
  if (!check)
    console.log(
      "Start as host, then reveal your own card in each window. Close either window to exit.",
    );
  const closed = Promise.race([
    a.page.waitForEvent("close", { timeout: 0 }),
    b.page.waitForEvent("close", { timeout: 0 }),
  ]);
  const path =
    "rooms/" + a.frames.find((f) => f.type === "room.snapshot").data.roomId;
  const auto = automate(
    bots,
    path,
    origin,
    () => !a.page.isClosed() && !b.page.isClosed(),
  );
  if (!check) {
    await Promise.race([closed, auto.then(() => closed)]);
    return;
  }
  await a.el("start").click();
  for (const w of [a, b]) {
    await w.page.bringToFront();
    await w.el("table").click();
    await w.el("clue-text").fill(w === a ? "Ombak" : "Kering");
    await w.el("clue").click();
  }
  await a.el("advance").click();
  await a.page.getByText("4 / 6 votes in").waitFor();
  for (const [w, target] of [
    [a, 2],
    [b, 1],
  ]) {
    await w.page.bringToFront();
    await w.el("vote-" + target).click();
    await w.el("lock-vote").click();
    if (target === 2) await w.el("voted").waitFor();
  }
  for (const w of [a, b]) await w.el("result").waitFor();
  await auto;
  for (const c of bots) await c.dispose();
  console.log("PASS interactive demo with four automatic API participants");
}
async function whiteGame() {
  const a = await windowFor("a"),
    b = await windowFor("b");
  await a.el("create").click();
  await a.el("name").fill("Rani");
  await a.el("white").click();
  await a.el("submit").click();
  const code = await a.el("code").innerText();
  await b.el("join").click();
  await b.el("name").fill("Dito");
  await b.el("room-code").fill(code);
  await b.el("submit").click();
  await b.el("code").waitFor();
  const bots = [];
  for (const displayName of ["Ayu", "Jo", "Eka", "Rio"]) {
    const c = await bot();
    bots.push(c);
    await post(c, "rooms/join", { code, displayName });
  }
  await a.el("start").click();
  await a.el("reveal").click();
  assert.equal(await a.el("role").innerText(), "Mr. White");
  const path =
    "rooms/" + a.frames.find((f) => f.type === "room.snapshot").data.roomId;
  await play({ a, b, bots, path, post, white: true });
  for (const c of bots) await c.dispose();
}
async function exercise() {
  const a = await windowFor("a"),
    b = await windowFor("b");
  await a.page.locator("[data-testid=peek] svg").waitFor();
  await a.shot("home");
  await b.page.emulateMedia({ reducedMotion: "reduce" });
  await a.el("create").click();
  await a.el("name").fill("Rani");
  await a.el("submit").click();
  await a.el("code").waitFor();
  const code = await a.el("code").innerText();
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  const rid = a.frames.find((f) => f.type === "room.snapshot").data.roomId;
  const path = "rooms/" + rid;
  await b.el("join").click();
  await b.el("name").fill("Dito");
  await b.el("room-code").fill(code);
  await b.el("submit").click();
  await a.page.getByText("Dito").waitFor();
  await b.page.getByText("Rani", { exact: true }).waitFor();
  assert.ok(await a.el("start").isDisabled());
  const cookies = await Promise.all([a.context.cookies(), b.context.cookies()]);
  const [first, second] = cookies.map((list) =>
    list.find((c) => c.name === "__Host-kyra"),
  );
  assert.ok(first.httpOnly && first.secure && first.value !== second.value);
  assert.equal((await post(a.context.request, "sessions", {})).seat, 1);
  const forged = await request.newContext({
    ...options,
    extraHTTPHeaders: { cookie: "__Host-kyra=" + "f".repeat(64) },
  });
  assert.equal((await forged.get("/api/v1/" + path)).status(), 401);
  await forged.dispose();
  assert.equal(
    (
      await post(
        a.context.request,
        path + "/start",
        { expectedRevision: 2 },
        undefined,
        422,
      )
    ).error.code,
    "PLAYER_COUNT",
  );
  const extra = await bot();
  assert.equal((await extra.get("/api/v1/" + path + "/self")).status(), 404);
  const outsiders = await browser.newContext(options);
  const outsider = await outsiders.newPage();
  await outsider.goto("/");
  await post(outsiders.request, "sessions", {});
  assert.equal(
    await outsider.evaluate(
      (path) =>
        new Promise((resolve) => {
          const ws = new WebSocket(
            location.origin.replace("https", "wss") +
              "/api/v1/" +
              path +
              "/stream",
            "kyra.v1",
          );
          ws.onopen = () => resolve("opened");
          ws.onerror = () => resolve("blocked");
        }),
      path,
    ),
    "blocked",
  );
  await outsiders.close();
  const bots = [];
  for (const displayName of ["Ayu", "Jo", "Eka", "Rio"]) {
    const c = await bot();
    bots.push(c);
    await post(c, "rooms/join", { code, displayName });
  }
  for (const w of [a, b]) await w.page.getByText("6 / 12").waitFor();
  await a.page.waitForFunction(
    () =>
      getComputedStyle(
        document.querySelector("[data-testid=start]").parentElement
          .parentElement.parentElement,
      ).opacity === "1",
  );
  await a.shot("lobby");
  assert.equal(
    (
      await post(
        b.context.request,
        path + "/start",
        { expectedRevision: 6 },
        undefined,
        403,
      )
    ).error.code,
    "FORBIDDEN",
  );
  await post(
    a.context.request,
    path + "/start",
    { expectedRevision: 6, role: "civilian" },
    undefined,
    400,
  );
  const stale = await post(
    a.context.request,
    path + "/start",
    { expectedRevision: 5 },
    undefined,
    409,
  );
  assert.ok(validate.Error(stale));
  assert.equal(stale.error.currentRevision, 6);
  const start = a.page.waitForRequest((r) => r.url().endsWith("/start"));
  await a.el("start").click();
  const key = (await start).headers()["idempotency-key"];
  for (const w of [a, b]) await w.el("reveal").waitFor();
  const replay = await post(
    a.context.request,
    path + "/start",
    { expectedRevision: 6 },
    key,
  );
  assert.equal(replay.revision, 7);
  assert.equal(
    replay.gameId,
    a.frames.find((f) => f.type === "room.snapshot" && f.data.game)?.data.game
      .id,
  );
  await a.page.bringToFront();
  await a.el("reveal").click();
  await a.page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await a.el("reveal").waitFor();
  await a.el("reveal").click();
  await a.el("role").waitFor();
  assert.equal(await a.el("role").innerText(), "Civilian");
  assert.equal(await a.el("word").innerText(), "Pantai");
  await a.page.waitForFunction(
    () =>
      document.querySelector("[data-testid=role]").getBoundingClientRect()
        .width > 250,
  );
  await a.shot("civilian");
  await a.el("hide").click();
  assert.equal(await a.page.getByText("Pantai").count(), 0);
  await b.page.bringToFront();
  await b.el("reveal").click();
  assert.equal(await b.el("role").innerText(), "Undercover");
  assert.equal(await b.el("word").innerText(), "Gurun");
  await b.shot("undercover");
  await b.page.reload();
  await b.el("reveal").waitFor();
  assert.equal(await b.el("word").count(), 0);
  await b.page.bringToFront();
  await b.el("reveal").click();
  assert.equal(await b.el("word").innerText(), "Gurun");
  for (const [i, w] of [a, b].entries()) {
    assert.deepEqual(w.errors, []);
    assert.ok(
      w.frames
        .filter((f) => f.type === "room.snapshot")
        .every((f) => f.data.roomId === rid),
    );
    assert.deepEqual(
      w.frames
        .find((f) => f.type === "room.snapshot" && f.data.revision === 6)
        .data.members.map((m) => m.displayName),
      ["Rani", "Dito", "Ayu", "Jo", "Eka", "Rio"],
    );
    const bodies = await Promise.all(w.bodies);
    for (const body of bodies)
      assert.ok(
        [
          validate.Membership,
          validate.Session,
          validate.Receipt,
          validate.Error,
        ].some((check) => check(body)),
      );
    const forbidden = i === 0 ? "Gurun" : "Pantai";
    assert.ok(!JSON.stringify([w.frames, bodies]).includes(forbidden));
    for (const frame of w.frames) {
      assert.ok(
        (frame.type === "room.snapshot"
          ? validate.PublicFrame
          : frame.type === "self.snapshot"
            ? validate.SelfFrame
            : frame.type === "presence.snapshot"
              ? validate.Presence
              : validate.Pong)(frame),
      );
      if (frame.type === "room.snapshot")
        assert.doesNotMatch(
          JSON.stringify(frame),
          /"(word|role|card|votes|Owners|sid|token)"/,
        );
      if (frame.type === "self.snapshot") assert.equal(frame.data.seat, i + 1);
    }
    const storage = await w.page.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage, document.cookie]),
    );
    assert.doesNotMatch(storage, /Pantai|Gurun|__Host-kyra|Rani|Dito/);
  }
  for (const [i, c] of bots.entries()) {
    const mine = await (await c.get("/api/v1/" + path + "/self")).json();
    assert.equal(mine.seat, i + 3);
    assert.equal(mine.card.word, "Pantai");
  }
  await extra.dispose();
  await play({ a, b, bots, path, post });
  for (const c of bots) await c.dispose();
  for (const w of [a, b]) await w.context.close();
  contexts.length = 0;
  await whiteGame();
  for (const w of contexts) await w.context.close();
  contexts.length = 0;
  await demo(true);
  assert.doesNotMatch(
    readFileSync(process.env.SERVER_LOG, "utf8"),
    /Rani|Dito|Pantai|Gurun|__Host-kyra/,
  );
  console.log(
    "PASS two isolated windows, four API players, Lottie, authenticated WS, private cards, idempotent replay and reload",
  );
}
try {
  await (process.env.DEMO ? demo() : process.env.SMOKE ? smoke() : exercise());
} catch (error) {
  for (const [i, w] of contexts.entries()) {
    if (!w.page.isClosed() && !process.env.DEMO) await w.shot("failure" + i);
    console.error(w.page.url(), w.frames.length);
  }
  if (process.env.SERVER_LOG)
    console.error(readFileSync(process.env.SERVER_LOG, "utf8").slice(-1400));
  throw error;
} finally {
  await browser.close();
}
