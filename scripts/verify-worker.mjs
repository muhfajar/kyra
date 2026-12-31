import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const origin = "https://kyra.weeknd-dev.workers.dev";
const login =
  "https://weeknd-dev.cloudflareaccess.com/cdn-cgi/access/login/kyra.weeknd-dev.workers.dev";
const paths = ["/", "/sw.js", "/api/v1/health/live", "/api/v1/health/ready"];
const {
  CF_ACCESS_CLIENT_ID: id,
  CF_ACCESS_CLIENT_SECRET: secret,
  GITHUB_STEP_SUMMARY,
} = process.env;
if (Boolean(id) !== Boolean(secret)) {
  throw new Error(
    "Set both Cloudflare Access service token secrets or neither.",
  );
}

async function request(path, headers = {}) {
  return fetch(origin + path, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
}

async function check(path) {
  const gate = await request(path);
  const location = gate.headers.get("location")?.split("?")[0];
  await gate.body?.cancel();
  if (gate.status !== 302 || location !== login) {
    throw new Error(
      `Expected the KYRA Access login redirect at ${path}, received HTTP ${gate.status}`,
    );
  }
  if (!id) return;
  const response = await request(path, {
    "CF-Access-Client-Id": id,
    "CF-Access-Client-Secret": secret,
  });
  if (response.status !== 200) {
    throw new Error(
      `Authenticated check at ${path} returned HTTP ${response.status}`,
    );
  }
  if (path.startsWith("/api/")) {
    if ((await response.json()).status !== "ok")
      throw new Error(`Unhealthy ${path}`);
  } else {
    const file = path === "/" ? "index.html" : "sw.js";
    if (
      (await response.text()) !==
      readFileSync("apps/client/dist/" + file, "utf8")
    ) {
      throw new Error(`Unexpected deployed ${file}`);
    }
  }
}

for (let attempt = 1; ; attempt++) {
  try {
    await Promise.all(paths.map(check));
    break;
  } catch (error) {
    if (attempt >= 12) throw error;
    await delay(5000);
  }
}
const report =
  `Verified Cloudflare Access at [KYRA](${origin}) for the homepage, service worker and both API health endpoints. ` +
  (id
    ? "Authenticated assets and API checks passed."
    : "Authenticated checks skipped because no Access service token was configured.");
console.log(report);
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, report + "\n");
