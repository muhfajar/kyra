export type Result = {
  schema: 1;
  gameId: string;
  game: "undercover";
  mode: "online" | "offline";
  endedAt: string;
  playerCount: number;
  rounds: number;
  winner: "civilian" | "undercover" | "mrWhite";
  wordLocale: "en" | "id";
};
export function valid(row: unknown): row is Result {
  if (!row || typeof row !== "object") return false;
  const r = row as Result;
  return (
    Object.keys(row).length === 9 &&
    r.schema === 1 &&
    r.game === "undercover" &&
    typeof r.gameId === "string" &&
    /^(g_[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(
      r.gameId,
    ) &&
    (r.mode === "online" || r.mode === "offline") &&
    typeof r.endedAt === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(r.endedAt) &&
    Number.isFinite(Date.parse(r.endedAt)) &&
    Number.isSafeInteger(r.playerCount) &&
    r.playerCount >= 6 &&
    r.playerCount <= 12 &&
    Number.isSafeInteger(r.rounds) &&
    r.rounds > 0 &&
    ["civilian", "undercover", "mrWhite"].includes(r.winner) &&
    ["id", "en"].includes(r.wordLocale)
  );
}
export function latest(rows: unknown[], add?: Result) {
  if (add && !valid(add)) throw Error("Invalid result");
  const unique = new Map<string, Result>();
  for (const row of rows) if (valid(row)) unique.set(row.gameId, row);
  if (add && !unique.has(add.gameId)) unique.set(add.gameId, add);
  return Array.from(unique.values())
    .sort(
      (a, b) =>
        b.endedAt.localeCompare(a.endedAt) || b.gameId.localeCompare(a.gameId),
    )
    .slice(0, 50);
}
