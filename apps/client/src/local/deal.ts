import { getRandomValues, randomUUID } from "expo-crypto";
import { start } from "./engine";
import { packs } from "./packs";
function draw(n: number) {
  const limit = Math.floor(2 ** 32 / n) * n;
  const value = new Uint32Array(1);
  do {
    getRandomValues(value);
  } while (value[0] >= limit);
  return value[0] % n;
}
export function deal(
  n: number,
  locale: keyof typeof packs,
  white: boolean,
  categories: string[] = Object.keys(packs[locale]),
) {
  const seats = Array.from({ length: n }, (_, i) => i + 1);
  const order = seats.slice();
  for (let i = n - 1; i > 0; i--) {
    const j = draw(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (
    !categories.length ||
    new Set(categories).size !== categories.length ||
    categories.some((slug) => !Object.hasOwn(packs[locale], slug))
  )
    throw new Error("Invalid category selection");
  const pack = categories.flatMap((slug) => packs[locale][slug]);
  const result = start({ seats, order, white, words: pack[draw(pack.length)] });
  if (!result.ok) throw new Error("Invalid local deal");
  return { gameId: randomUUID(), state: result.state };
}
