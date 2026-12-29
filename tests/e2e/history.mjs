import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(
  new URL("../../apps/client/package.json", import.meta.url),
);
const ts = require("typescript");
const source = ["model", "store.web"]
  .map((file) =>
    readFileSync("apps/client/src/history/" + file + ".ts", "utf8"),
  )
  .join("\n")
  .replace(/^import .* from ".\/model";/m, "");
const js = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
  },
}).outputText;

export async function verifyHistory(page, origin) {
  const other = await page.context().newPage();
  await other.goto(origin + "/");
  const tabs = [page, other];
  for (const tab of tabs)
    await tab.addScriptTag({
      content:
        "(()=>{const exports={};" +
        js +
        "\n window.testStore=exports.historyStore})()",
    });
  const save = (change, i = 0) =>
    tabs[i % 2].evaluate((change) => window.testStore(change), change);
  const rows = Array.from({ length: 51 }, (_, i) => ({
    schema: 1,
    game: "undercover",
    mode: i % 2 ? "offline" : "online",
    winner: "civilian",
    playerCount: 6,
    rounds: 2,
    wordLocale: "en",
    gameId: "g_" + i.toString(16).padStart(32, "0"),
    endedAt: new Date(1750000000000 + i).toISOString(),
  }));
  await Promise.all(rows.map(save));
  const expected = rows.slice(1).reverse();
  assert.deepEqual(await save({ ...rows[40], rounds: 3 }), expected);
  await assert.rejects(save({ ...rows[0], word: "secret" }));
  await other.evaluate(async (row) => {
    const request = indexedDB.open("kyra");
    await new Promise((resolve, reject) => {
      request.onsuccess = () => {
        const tx = request.result.transaction("results", "readwrite");
        tx.objectStore("results").put({ ...row, extra: true });
        tx.oncomplete = resolve;
        tx.onabort = reject;
        request.result.close();
      };
    });
  }, rows[0]);
  assert.deepEqual(await save(), expected);
  await other.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("Quota", "QuotaExceededError");
    };
  });
  await assert.rejects(
    save({ ...rows[0], endedAt: "2030-01-01T00:00:00.000Z" }, 1),
  );
  assert.deepEqual(await save(), expected);
  await save("clear");
  assert.deepEqual(await save(undefined, 1), []);
  await other.close();
  console.log(
    "PASS concurrent history, 51st eviction, replay, corruption, quota rollback and clear",
  );
}
