import { allowed, chooseCategories } from "./categories.mjs";
import { verifyHistory } from "./history.mjs";
let build = "initial";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import {
  existsSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import assert from "node:assert/strict";
const require = createRequire(
  new URL("../../apps/client/package.json", import.meta.url),
);
const { chromium } = require("playwright");
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = mkdtempSync(join(tmpdir(), "kyra-pwa-"));
const root = "apps/client/dist";
const shots = ".local/screens";
mkdirSync(shots, { recursive: true });
const errors = [],
  forbidden = [];
let context, page;
const server = createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  if (pathname.startsWith("/api/")) forbidden.push(pathname);
  const file = join(root, pathname === "/" ? "index.html" : pathname);
  try {
    let data = readFileSync(file);
    if (pathname === "/sw.js" && build !== "initial") {
      data = data
        .toString()
        .replace("kyra-shell-", "kyra-shell-" + build + "-");
      if (build === "broken")
        data = data.replace("const FILES=[", 'const FILES=["/missing.js",');
    }
    res.setHeader(
      "Content-Type",
      {
        ".html": "text/html",
        ".js": "application/javascript",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ttf": "font/ttf",
        ".webmanifest": "application/manifest+json",
      }[extname(file)] || "application/octet-stream",
    );
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
const launch = async (offline) => {
  context = await chromium.launchPersistentContext(profile, {
    executablePath:
      process.env.CHROME_BIN || (existsSync(chrome) ? chrome : undefined),
    offline,
    headless: true,
    viewport: { width: 390, height: 844 },
    locale: "en-US",
  });
  page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(6500);
  context.on("request", (r) => {
    if (
      r.url().startsWith(origin + "/api/") ||
      !r.url().startsWith(origin + "/")
    )
      forbidden.push(r.url());
  });
  page.on("websocket", (ws) => forbidden.push(ws.url()));
  page.on("pageerror", (err) => {
    errors.push(err.message);
    console.error(err.message);
  });
  const response = await page.goto(origin + "/");
  assert.equal(response.fromServiceWorker(), offline);
  if (offline) assert.equal(await page.evaluate(() => navigator.onLine), false);
  await el("ready").waitFor();
};
const el = (id) => page.getByTestId(id);
let keyboardOnly = false;
async function click(id) {
  if (!keyboardOnly) return el(id).click();
  await el(id).waitFor();
  for (let i = 0; i < 45; i++) {
    if (await el(id).evaluate((node) => document.activeElement === node))
      return page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
  }
  throw Error("Cannot reach " + id + " by keyboard");
}
const shot = (name) =>
  page.screenshot({ path: shots + "/offline-" + name + ".png" });
const hidden = async () => {
  for (const id of ["word", "role", "lock", "local-guess"])
    assert.equal(await el(id).count(), 0, id + " leaked");
};
async function scan() {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const failures = await page.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      })
    ).violations.map((v) => [
      v.id,
      v.nodes.slice(0, 2).map((n) => n.failureSummary),
    ]),
  );
  assert.deepEqual(failures, []);
}
async function revealAll(n) {
  const spies = [];
  let white, answer;
  for (let seat = 1; seat <= n; seat++) {
    await el("handoff").waitFor();
    await hidden();
    if (!keyboardOnly && n === 6 && seat === 1) {
      await page.locator("[data-testid=pass] svg").waitFor();
      await shot("pass");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await el("reveal").waitFor();
      await click("reveal");
      await el("role").waitFor();
      const secret = await el("word").innerText();
      await page.goBack();
      await el("handoff").waitFor();
      await hidden();
      assert.ok(!(await page.locator("body").ariaSnapshot()).includes(secret));
    }
    await click("confirm-seat");
    await click("reveal");
    await el("role").waitFor();
    const role = await el("role").innerText();
    if (role === "Undercover") spies.push(seat);
    else if (role === "Mr. White") {
      white = seat;
      assert.equal(await el("word").count(), 0);
    } else answer = await el("word").innerText();
    await click("hide");
    await hidden();
  }
  assert.equal(spies.length, n >= 9 ? 2 : 1);
  return { spies, white, answer };
}
async function clues(n) {
  for (let i = 0; i < n; i++) await click("spoken");
  await click("open-vote");
}
async function vote(targets, interrupt = false) {
  for (const [i, pick] of targets.entries()) {
    await el("handoff").waitFor();
    await click("confirm-seat");
    assert.equal(await el("pick-" + (i + 1)).count(), 0);
    await click("pick-" + pick);
    if (interrupt && i === 0) {
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await el("handoff").waitFor();
      await hidden();
      await click("confirm-seat");
      assert.ok(await el("lock").isDisabled());
      await click("pick-" + pick);
    }
    await click("lock");
    await hidden();
  }
}
function everyone(n, target) {
  return Array.from({ length: n }, (_, i) =>
    i + 1 === target ? (target === 1 ? 2 : 1) : target,
  );
}
try {
  await launch(false);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const cached = await page.evaluate(async () => {
    const c = await caches.open(
      (await caches.keys()).find((k) => k.startsWith("kyra-shell-")),
    );
    return (await c.keys()).map((r) => new URL(r.url).pathname);
  });
  assert.ok(
    cached.includes("/") &&
      cached.includes("/manifest.webmanifest") &&
      cached.some((p) => p.includes("lottie-")),
  );
  assert.ok(!cached.some((p) => p.startsWith("/api/")));
  await click("local");
  await click("deal");
  await el("handoff").waitFor();
  const update = () =>
    page.evaluate(async () => {
      const r = await navigator.serviceWorker.ready;
      return new Promise((resolve, reject) => {
        setTimeout(() => reject(Error("update timeout")), 10000);
        r.addEventListener(
          "updatefound",
          () => {
            const w = r.installing;
            w.addEventListener("statechange", () => {
              if (["installed", "redundant"].includes(w.state))
                resolve(w.state);
            });
          },
          { once: true },
        );
        r.update().catch(reject);
      });
    });
  const keys = () => page.evaluate(() => caches.keys());
  const original = await keys();
  build = "broken";
  assert.equal(await update(), "redundant");
  assert.deepEqual(await keys(), original);
  build = "next";
  assert.equal(await update(), "installed");
  assert.equal((await keys()).length, 2);
  assert.ok(
    await page.evaluate(
      async () => !!(await navigator.serviceWorker.ready).waiting,
    ),
  );
  await el("handoff").waitFor();
  await page.close();
  page = await context.newPage();
  await page.goto(origin + "/");
  await page.waitForFunction(
    async () => {
      const k = await caches.keys();
      return k.length === 1 && k[0].startsWith("kyra-shell-next-");
    },
    null,
    { timeout: 7000 },
  );
  console.log(
    "PASS failed update rollback, waiting during play, activation and cleanup after close",
  );
  await context.close();
  await new Promise((resolve) => server.close(resolve));
  console.log(
    "PASS initial install. Static server stopped, reopening browser without network.",
  );
  await launch(true);
  await page.locator("[data-testid=peek] svg").waitFor();
  assert.ok(await el("create").isDisabled());
  await shot("home");
  await scan();
  await click("local");
  await el("alias-1").fill("Rani");
  await el("alias-2").fill("rANi");
  assert.ok(await el("deal").isDisabled());
  await el("alias-2").fill("Dito");
  await shot("setup");
  await scan();
  await chooseCategories(page, "deal", "en");
  await scan();
  await click("categories-done");
  await click("deal");
  const { spies, answer: firstWord } = await revealAll(6);
  assert.ok(allowed("en").some((pair) => pair.civilian === firstWord));
  await clues(6);
  await vote([2, 1, 1, 2, 1, 2], true);
  await page.locator("[data-testid=tie] svg").waitFor();
  await vote([2, 1, 1, 2, 1, 2]);
  await clues(6);
  await vote(everyone(6, spies[0]));
  await el("local-result").waitFor();
  await page.locator("[data-testid=stars][data-settled=true]").waitFor();
  await shot("result");
  await scan();
  console.log(
    "PASS 6 seats, keyboard handoff, Back, blur, double tie, second round, Civilian win and Lottie",
  );
  await click("again");
  await click("language");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 640 });
  await el("alias-1").fill("Pemain dengan nama lama");
  for (let i = 0; i < 6; i++) await click("add");
  assert.ok(await el("add").isDisabled());
  await click("pack-id");
  await click("categories");
  assert.equal(await page.getByRole("checkbox", { checked: true }).count(), 2);
  assert.ok((await el("category-music").innerText()).includes("Musik"));
  await click("category-animals");
  await click("categories-done");
  await click("local-white");
  await click("deal");
  const { white, answer } = await revealAll(12);
  assert.ok(white);
  assert.ok(allowed("id", ["music"]).some((pair) => pair.civilian === answer));
  console.log("PASS offline category filters in both languages");
  await page.setViewportSize({ width: 840, height: 390 });
  await clues(12);
  await vote(everyone(12, white));
  await click("confirm-seat");
  await el("local-guess").fill(answer);
  await click("local-guess-submit");
  await el("local-result").waitFor();
  assert.ok(
    (await page.locator("body").innerText()).includes("Mr. White menang!"),
  );
  await click("local-home");
  await page.reload();
  await click("history");
  await el("history-row").first().waitFor();
  assert.equal(await el("history-row").count(), 2);
  await click("clear");
  await click("cancel-clear");
  await click("clear");
  await click("confirm-clear");
  await el("empty").waitFor();
  await click("history-back");
  await click("local");
  await click("deal");
  await page.reload();
  await el("deal").waitFor();
  await click("local-back");
  await click("history");
  await el("empty").waitFor();
  assert.equal(
    await page.evaluate(() => localStorage.getItem("kyra.language")),
    "id",
  );
  await verifyHistory(page, origin);
  await page.evaluate(async () => {
    const c = await caches.open((await caches.keys())[0]);
    for (const r of await c.keys())
      if (r.url.includes("lottie-")) await c.delete(r);
  });
  await (await context.newCDPSession(page)).send("Network.clearBrowserCache");
  await context.close();
  await launch(true);
  assert.equal(await page.evaluate(() => document.documentElement.lang), "id");
  for (const width of [1440, 768, 320]) {
    await page.setViewportSize({ width, height: 640 });
    await el("local").waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  keyboardOnly = true;
  await click("local");
  await click("deal");
  const fallback = await revealAll(6);
  await clues(6);
  await vote(everyone(6, fallback.spies[0]));
  await el("local-result").waitFor();
  assert.equal(await page.locator("[data-testid=stars] svg").count(), 0);
  console.log(
    "PASS Indonesian cold start and keyboard-only game at 320px without Lottie",
  );
  keyboardOnly = false;
  await click("again");
  await page.clock.install();
  await el("alias-1").fill("Temporary");
  await click("deal");
  await click("confirm-seat");
  await click("reveal");
  await el("word").waitFor();
  await page.clock.fastForward(86400001);
  await el("local-expired").waitFor();
  await hidden();
  assert.equal(await el("alias-1").inputValue(), "");
  console.log("PASS offline 24-hour deadline clears private card and aliases");
  assert.deepEqual(forbidden, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS 12 seats, Indonesian, reduced motion, White win, replay, local history, clear, abandonment, no API or WS",
  );
} catch (error) {
  if (page && !page.isClosed()) {
    await shot("failure");
    console.error((await page.locator("body").innerText()).slice(-450));
  }
  throw error;
} finally {
  await context?.close();
  if (server.listening) server.close();
  rmSync(profile, { recursive: true, force: true });
}
