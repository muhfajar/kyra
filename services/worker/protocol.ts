import catalog from "./catalog.generated.json";
import { clean, type Deal } from "../../apps/client/src/local/engine";

export type Settings = {
  game: "undercover";
  wordLocale: "en" | "id";
  mrWhite: boolean;
  categories?: string[];
};
export const packs: Record<string, Record<string, Deal["words"][]>> = catalog;
export const id = () => crypto.randomUUID().replaceAll("-", "");
export const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export class Failure extends Error {
  constructor(
    public code: string,
    public currentRevision?: number,
  ) {
    super(code);
  }
}
export function fail(code = "INVALID_INPUT", revision?: number): never {
  throw new Failure(code, revision);
}
export function json(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}
export function reject(error: unknown) {
  if (!(error instanceof Failure)) {
    console.error({
      event: "worker.request_failed",
      code: "TEMPORARILY_UNAVAILABLE",
    });
  }
  const { code, currentRevision } =
    error instanceof Failure ? error : new Failure("TEMPORARILY_UNAVAILABLE");
  const statuses: Record<string, number> = {
    INVALID_INPUT: 400,
    TOO_LARGE: 413,
    JSON_REQUIRED: 415,
    SESSION_EXPIRED: 401,
    ORIGIN_DENIED: 403,
    FORBIDDEN: 403,
    ROOM_UNAVAILABLE: 404,
    ROOM_EXPIRED: 410,
    PLAYER_COUNT: 422,
    INVALID_TARGET: 422,
    INVALID_CLUE: 422,
    INVALID_GUESS: 422,
    RATE_LIMITED: 429,
    TEMPORARILY_UNAVAILABLE: 503,
  };
  const status = statuses[code] ?? 409;
  const retryable = status === 429 || status === 503;
  return json(
    {
      v: 1,
      error: { code, currentRevision, retryable },
      requestId: "req_" + id(),
    },
    status,
    retryable ? { "Retry-After": status === 429 ? "60" : "1" } : {},
  );
}
export async function digest(input: string, secret?: string) {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const bytes = secret
    ? await crypto.subtle.sign(
        "HMAC",
        await crypto.subtle.importKey(
          "raw",
          encoder.encode(secret),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        ),
        data,
      )
    : await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
export type Input = {
  displayName?: string;
  settings?: Settings;
  code?: string;
  expectedRevision?: number;
  type?:
    "vote" | "transfer" | "clue" | "guess" | "passGuess" | "advance" | "leave";
  targetSeat?: number;
  text?: string;
};
export async function parse(req: Request, op: string): Promise<Input> {
  if (
    req.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    fail("JSON_REQUIRED");
  const reader = req.body?.getReader();
  if (!reader) fail();
  const bytes = new Uint8Array(4096);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > bytes.length) fail("TOO_LARGE");
    bytes.set(value, length);
    length += value.length;
  }
  let b: Record<string, unknown>;
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, length),
    );
    b = JSON.parse(raw);
    // All v1 payloads are flat. Count keys before parsing can discard duplicates.
    if (
      !b ||
      typeof b !== "object" ||
      Array.isArray(b) ||
      raw.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length !==
        Object.keys(b).length + 1
    )
      fail();
  } catch {
    fail();
  }
  const exact = (...keys: string[]) => {
    if (
      keys.length !== Object.keys(b).length ||
      keys.some((k) => !Object.hasOwn(b, k))
    )
      fail();
  };
  if (op === "session") {
    exact();
    return {};
  }
  if (op === "create" || op === "join") {
    if (typeof b.displayName !== "string") fail();
    const displayName = clean(b.displayName, Number.MAX_SAFE_INTEGER).trim();
    if (!displayName || Array.from(displayName).length > 24) fail();
    if (op === "join") {
      exact("displayName", "code");
      if (
        typeof b.code !== "string" ||
        !/^[A-HJ-NP-Z2-9]{6}$/i.test(b.code.trim())
      )
        fail();
      return { displayName, code: b.code.trim().toUpperCase() };
    }
    const { game, wordLocale, mrWhite, categories } = b;
    exact(
      "displayName",
      "game",
      "wordLocale",
      "mrWhite",
      ...(categories === undefined ? [] : ["categories"]),
    );
    if (
      game !== "undercover" ||
      (wordLocale !== "en" && wordLocale !== "id") ||
      typeof mrWhite !== "boolean"
    )
      fail();
    if (
      categories !== undefined &&
      (!Array.isArray(categories) ||
        !categories.length ||
        new Set(categories).size !== categories.length ||
        categories.some(
          (c) => typeof c !== "string" || !Object.hasOwn(packs[wordLocale], c),
        ))
    )
      fail();
    return {
      displayName,
      settings: { game, wordLocale, mrWhite, categories: categories?.sort() },
    };
  }
  const { expectedRevision, type, targetSeat, text } = b;
  if (
    typeof expectedRevision !== "number" ||
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 1
  )
    fail();
  if (op === "start") {
    exact("expectedRevision");
    return { expectedRevision };
  }
  const fields = ["expectedRevision", "type"];
  switch (type) {
    case "vote":
    case "transfer":
      exact(...fields, "targetSeat");
      if (typeof targetSeat !== "number" || !Number.isSafeInteger(targetSeat))
        fail();
      return { type, expectedRevision, targetSeat };
    case "clue":
    case "guess":
      exact(...fields, "text");
      if (typeof text !== "string") fail();
      return { type, expectedRevision, text };
    case "advance":
    case "passGuess":
    case "leave":
      exact(...fields);
      return { type, expectedRevision };
    default:
      fail();
  }
}
