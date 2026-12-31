import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { validate } from "../contracts.mjs";
const require = createRequire(
  new URL("../../apps/client/package.json", import.meta.url),
);
const { chromium } = require("playwright");
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_BIN || (existsSync(chrome) ? chrome : undefined),
});
const origin = process.env.PUBLIC_ORIGIN;
const api = origin + "/api/v1/";
const clients = await Promise.all(
  Array.from({ length: 7 }, () => browser.newContext()),
);
const [host, guest, , , , , outsider] = clients;
async function post(
  c,
  path,
  payload,
  status = 200,
  key = crypto.randomUUID(),
  from = origin,
) {
  const response = await c.request.post(api + path, {
    headers: {
      Origin: from,
      "Idempotency-Key": key,
      "Content-Type": "application/json",
    },
    data: payload,
  });
  assert.equal(response.status(), status, path);
  assert.equal(response.headers()["cache-control"], "no-store");
  const data = await response.json();
  if (status >= 400) assert.ok(validate.Error(data));
  return data;
}
async function open(c, path) {
  const page = await c.newPage();
  await page.goto(origin + "/peek.svg");
  await page.evaluate((path) => {
    window.framesSeen = [];
    window.socket = new WebSocket(
      location.origin.replace(/^http/, "ws") + path,
      "kyra.v1",
    );
    window.socket.onmessage = (e) => window.framesSeen.push(JSON.parse(e.data));
  }, path);
  await page.waitForFunction(() =>
    window.framesSeen.some((f) => f.type === "self.snapshot"),
  );
  return page;
}
try {
  await post(host, "sessions", {}, 403, undefined, "https://untrusted.example");
  await post(
    host,
    "rooms",
    {
      game: "undercover",
      wordLocale: "en",
      mrWhite: false,
      displayName: "Guest",
    },
    401,
  );
  for (const c of clients) {
    const session = await post(c, "sessions", {});
    assert.ok(validate.Session(session));
    assert.equal(session.idleSeconds, 86400);
    const [cookie] = await c.cookies();
    assert.ok(cookie.httpOnly && cookie.secure && cookie.sameSite === "Strict");
  }
  const create = {
    game: "undercover",
    wordLocale: "en",
    mrWhite: true,
    displayName: "Host",
    categories: ["music", "animals"],
  };
  await post(
    host,
    "rooms",
    JSON.stringify(create).replace("{", '{"game":"undercover",'),
    400,
  );
  await post(host, "rooms", { ...create, categories: [] }, 400);
  const key = crypto.randomUUID();
  const membership = await post(host, "rooms", create, 201, key);
  assert.ok(validate.Membership(membership));
  assert.deepEqual(
    await post(
      host,
      "rooms",
      { ...create, categories: ["animals", "music"] },
      201,
      key,
    ),
    membership,
  );
  assert.equal(
    (await post(host, "rooms", { ...create, displayName: "New" }, 409, key))
      .error.code,
    "KEY_REUSED",
  );
  const room = "rooms/" + membership.roomId;
  const stream = "/api/v1/" + room + "/stream";
  for (const suffix of ["", "/self"])
    assert.equal(
      (await outsider.request.get(api + room + suffix)).status(),
      404,
    );
  const first = await open(host, stream);
  for (let i = 1; i < 6; i++)
    await post(clients[i], "rooms/join", {
      code: membership.code,
      displayName: "Guest " + i,
    });
  const second = await open(guest, stream);
  await post(guest, room + "/start", { expectedRevision: 6 }, 403);
  await post(host, room + "/actions", {
    type: "transfer",
    targetSeat: 2,
    expectedRevision: 6,
  });
  await second.close();
  const resumed = await post(guest, "sessions", {});
  assert.equal(resumed.seat, 2);
  const reconnected = await open(guest, stream);
  await reconnected.close();
  await first.waitForFunction(
    () =>
      window.framesSeen.some(
        (f) =>
          f.type === "room.snapshot" &&
          f.data.revision === 8 &&
          f.data.hostSeat === 1,
      ),
    undefined,
    { timeout: 75000 },
  );
  const stale = await post(host, room + "/start", { expectedRevision: 7 }, 409);
  assert.equal(stale.error.currentRevision, 8);
  const startKey = crypto.randomUUID();
  const starts = await Promise.all(
    [1, 2].map(() =>
      post(host, room + "/start", { expectedRevision: 8 }, 200, startKey),
    ),
  );
  assert.deepEqual(starts[0], starts[1]);
  await first.waitForFunction(() =>
    window.framesSeen.some(
      (f) => f.type === "self.snapshot" && f.data.revision === 9,
    ),
  );
  const frames = await first.evaluate(() => window.framesSeen);
  for (const f of frames) {
    if (f.type === "room.snapshot") assert.ok(validate.PublicFrame(f));
    if (f.type === "self.snapshot")
      assert.ok(validate.SelfFrame(f) && f.data.seat === 1);
  }
  const cards = await Promise.all(
    clients
      .slice(0, 6)
      .map(
        async (c) =>
          (await (await c.request.get(api + room + "/self")).json()).card,
      ),
  );
  assert.equal(
    cards.filter((card) => card.role === "mrWhite" && card.word === null)
      .length,
    1,
  );
  console.log(
    "PASS Worker membership privacy, idempotency, transfer, reconnect, automatic election and Mr. White",
  );
  const page = await outsider.newPage();
  await page.goto(origin);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await outsider.setOffline(true);
  const response = await page.reload();
  assert.ok(response.fromServiceWorker());
  await page.getByTestId("local").click();
  await page.getByTestId("local-back").waitFor();
  console.log("PASS Worker PWA cold offline reload and Pass & Play setup");
} finally {
  await browser.close();
}
