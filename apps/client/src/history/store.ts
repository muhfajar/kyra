import { openDatabaseSync } from "expo-sqlite";
import Storage from "expo-sqlite/kv-store";
import { latest, type Result } from "./model";
export async function historyStore(
  change?: Result | "clear",
): Promise<Result[]> {
  const db = openDatabaseSync("kyra.db");
  try {
    db.execSync(
      "CREATE TABLE IF NOT EXISTS results(gameId TEXT PRIMARY KEY, payload TEXT NOT NULL)",
    );
    let rows: Result[] = [];
    db.withTransactionSync(() => {
      const saved = db.getAllSync<{ payload: string }>(
        "SELECT payload FROM results",
      );
      const decoded = saved.map((row) => {
        try {
          return JSON.parse(row.payload);
        } catch {
          return null;
        }
      });
      rows = change === "clear" ? [] : latest(decoded, change);
      if (change || saved.length !== rows.length) {
        db.execSync("DELETE FROM results");
        for (const row of rows)
          db.runSync(
            "INSERT INTO results VALUES (?,?)",
            row.gameId,
            JSON.stringify(row),
          );
      }
    });
    return rows;
  } finally {
    db.closeSync();
  }
}
export const preference = {
  get: () => Storage.getItemSync("kyra.language"),
  set: (lang: string) => Storage.setItemSync("kyra.language", lang),
};
