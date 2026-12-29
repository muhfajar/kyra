import { latest, type Result } from "./model";

// The read, validation, insert and eviction share one serialized transaction across tabs.
export function historyStore(change?: Result | "clear"): Promise<Result[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("kyra", 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore("results", {
        keyPath: "gameId",
      });
      store.createIndex("byTime", ["endedAt", "gameId"]);
    };
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(Error("Blocked storage"));
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("results", "readwrite");
        const store = tx.objectStore("results");
        let rows: Result[] = [];
        tx.oncomplete = () => resolve(rows);
        tx.onabort = () => reject(tx.error ?? Error("Write failed"));
        if (change === "clear") {
          store.clear();
          return;
        }
        const request = store.getAll();
        request.onsuccess = () => {
          try {
            rows = latest(request.result, change);
            if (change || request.result.length !== rows.length) {
              store.clear();
              for (const row of rows) store.put(row);
            }
          } catch {
            tx.abort();
          }
        };
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}
export const preference = {
  get: () => localStorage.getItem("kyra.language"),
  set: (lang: string) => localStorage.setItem("kyra.language", lang),
};
