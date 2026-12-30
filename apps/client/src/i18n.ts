import en from "./en.json";
import id from "./id.json";

export type Key = keyof typeof en;
export type T = (key: Key, fields?: Record<string, string | number>) => string;
const dictionaries: Record<"id" | "en", Record<Key, string>> = { en, id };
export function translator(locale: "en" | "id"): T {
  return (key, fields = {}) =>
    dictionaries[locale][key].replace(/\{(\w+)\}/g, (_, field) =>
      String(fields[field] ?? ""),
    );
}

// Newly added JSON categories remain usable before their translations land.
export function categoryName(t: T, slug: string) {
  const key = "category." + slug;
  return Object.hasOwn(en, key)
    ? t(key as Key)
    : slug.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
}
