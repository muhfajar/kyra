// Only manipulates a freshly named local Compose project. Never target a shared stack.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createHash, X509Certificate, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
const require = createRequire(
  new URL("../../apps/client/package.json", import.meta.url),
);
const { chromium, request } = require("playwright");
const project = "kyra-test-" + randomUUID();
const origin = "https://localhost:18444";
const opts = { baseURL: origin, ignoreHTTPSErrors: true, timeout: 6000 };
const env = {
  ...process.env,
  KYRA_TAG: "local",
  REDIS_HOST: "redis",
  REDIS_URL: "",
  PUBLIC_ORIGIN: origin,
  KYRA_OPS_PORT: "19090",
  KYRA_HTTPS_BIND: "127.0.0.1:18444",
  KYRA_TLS_PORT: "18444",
  SESSION_DIGEST_KEY: "",
  OTEL_EXPORTER_OTLP_ENDPOINT: "",
};
const compose = (...args) =>
  execFileSync(
    "docker",
    [
      "compose",
      "-p",
      project,
      "-f",
      "compose.yaml",
      "-f",
      "compose.tls.yaml",
      ...args,
    ],
    { env, stdio: ["ignore", "pipe", "inherit"], timeout: 100000 },
  ).toString();
const up = () =>
  compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60");
async function post(client, path, data) {
  const res = await client.post("/api/v1/" + path, {
    headers: { Origin: origin, "Idempotency-Key": randomUUID() },
    data,
  });
  if (!res.ok()) throw Error("Unexpected HTTP " + res.status());
  return res.json();
}
async function ready(client) {
  for (let n = 0; n < 60; n++) {
    const res = await client.get("/api/v1/health/ready").catch(() => null);
    if (res?.ok()) return;
    await sleep(500);
  }
  throw Error("readiness failed");
}
let browser;
try {
  up();
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  // Trust only this isolated proxy certificate in the temporary Chromium process.
  const probe = await request.newContext(opts);
  await ready(probe);
  await probe.dispose();
  const cert = execFileSync(
    "openssl",
    [
      "s_client",
      "-connect",
      "127.0.0.1:18444",
      "-servername",
      "localhost",
      "-showcerts",
    ],
    { input: "", stdio: ["pipe", "pipe", "ignore"] },
  )
    .toString()
    .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)[0];
  const key = new X509Certificate(cert).publicKey.export({
    type: "spki",
    format: "der",
  });
  const pin = createHash("sha256").update(key).digest("base64");
  browser = await chromium.launch({
    args: ["--ignore-certificate-errors-spki-list=" + pin],
    executablePath:
      process.env.CHROME_BIN || (existsSync(chrome) ? chrome : undefined),
  });
  const ctx = await browser.newContext({ ...opts, locale: "en-US" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  page.setDefaultTimeout(15000);
  await ready(ctx.request);
  await page.goto("/");
  await page.getByTestId("ready").waitFor();
  const host = ctx.request;
  const session = await post(host, "sessions", {});
  assert.ok(session.idleSeconds <= 86400 && session.idleSeconds > 86300);
  const { roomId, code } = await post(host, "rooms", {
    displayName: "ReleaseCanary",
    game: "undercover",
    wordLocale: "en",
    mrWhite: false,
  });
  for (let i = 2; i <= 6; i++) {
    const guest = await request.newContext(opts);
    await post(guest, "sessions", {});
    await post(guest, "rooms/join", { displayName: "Guest " + i, code });
    await guest.dispose();
  }
  const path = "rooms/" + roomId;
  await post(host, path + "/start", { expectedRevision: 6 });
  const self = async () => (await host.get("/api/v1/" + path + "/self")).json();
  const card = await self();
  assert.ok(card.card?.word);
  await page.goto("/?mode=room");
  await page.getByTestId("reveal").click();
  await page.getByTestId("word").waitFor();
  const previous = process.env.KYRA_PREVIOUS_TAG;
  for (const tag of previous ? [previous, "local"] : ["local"]) {
    const start = Date.now();
    if (previous) {
      env.KYRA_TAG = tag;
      up();
    } else compose("restart", "app");
    await ready(host);
    await page.getByTestId("reveal").waitFor();
    assert.equal(await page.getByTestId("word").count(), 0);
    assert.ok(
      JSON.stringify(await self()) === JSON.stringify(card),
      "private view changed",
    );
    assert.ok((await page.reload()).fromServiceWorker());
    await page.getByTestId("reveal").click();
    await page.getByTestId("word").waitFor();
    console.log(
      "PASS TLS, WSS, cached shell and private recovery",
      tag,
      Date.now() - start,
      "ms",
    );
  }
  const status = await fetch("http://127.0.0.1:19090/status");
  assert.equal((await status.json()).Redis, true);
  compose("stop", "redis");
  assert.equal((await host.get("/api/v1/health/ready")).status(), 503);
  compose("start", "redis");
  await ready(host);
  assert.equal((await host.get("/api/v1/" + path + "/self")).status(), 401);
  await page.getByTestId("create").waitFor({ timeout: 45000 });
  assert.equal(await page.getByTestId("word").count(), 0);
  assert.equal((await post(host, "sessions", {})).roomId, null);
  assert.deepEqual(errors, []);
  const logs = compose("logs", "--no-color", "app", "proxy", "redis");
  for (const marker of ["ReleaseCanary", roomId, code, card.card.word])
    assert.ok(!logs.includes(marker), "private log canary");
  console.log(
    "PASS Redis outage, readiness, session loss, secret concealment and clean logs",
  );
} finally {
  await browser?.close();
  compose("down", "-v", "--timeout", "15");
}
