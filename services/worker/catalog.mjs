import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import loader from "../../apps/client/scripts/packs.cjs";

loader.checkPacks();
const packs = {};
for (const lang of ["en", "id"]) {
  const names = readdirSync(loader.catalog + "/" + lang)
    .filter((name) => name.endsWith(".json"))
    .sort();
  packs[lang] = Object.fromEntries(
    names.map((name) => [
      name.slice(0, -5),
      JSON.parse(
        readFileSync(loader.catalog + "/" + lang + "/" + name, "utf8"),
      ),
    ]),
  );
}
writeFileSync("catalog.generated.json", JSON.stringify(packs));
