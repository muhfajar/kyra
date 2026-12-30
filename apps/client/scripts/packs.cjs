const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync, readdirSync } = require("node:fs");
const path = require("node:path");
const catalog = path.resolve(
  __dirname,
  "../../../services/api/internal/catalog",
);
const lock = path.join(catalog, "packs.lock");
function checkPacks(update = false) {
  const digests = {};
  const packs = {};
  for (const locale of ["id", "en"]) {
    const files = readdirSync(path.join(catalog, locale))
      .filter((name) => name.endsWith(".json"))
      .sort();
    const seen = new Map();
    const all = (packs[locale] = []);
    for (const file of files) {
      const name = locale + "/" + file;
      if (!/^[a-z]+(?:-[a-z]+)*\.json$/.test(file))
        throw Error("Use lowercase hyphenated category names: " + name);
      const raw = readFileSync(path.join(catalog, name));
      let pairs;
      try {
        pairs = JSON.parse(raw);
      } catch (error) {
        throw Error(name + ": " + error.message);
      }
      if (!Array.isArray(pairs) || !pairs.length)
        throw Error("Empty or invalid category: " + name);
      for (const [index, pair] of pairs.entries()) {
        const at = name + " pair " + (index + 1);
        const invalid = () => new Error("Invalid word pair at " + at);
        if (!pair || Object.keys(pair).length !== 2) throw invalid();
        for (const word of [pair.civilian, pair.undercover]) {
          if (
            typeof word !== "string" ||
            !word ||
            word !== word.normalize("NFC").trim() ||
            Array.from(word).length > 64 ||
            /[\p{Cc}\p{Bidi_Control}]/u.test(word)
          )
            throw invalid();
          const key = word.toLowerCase().replace(/ +/g, " ");
          if (seen.has(key))
            throw Error("Duplicate at " + at + " and " + seen.get(key));
          seen.set(key, at);
        }
      }
      all.push(...pairs);
      digests[name] = createHash("sha256").update(raw).digest("hex");
    }
    if (all.length < 20) throw Error("Incomplete word pack: " + locale);
    if (update)
      console.log(locale, files.length, "categories,", all.length, "pairs");
  }
  const contents = JSON.stringify(digests, null, 2) + "\n";
  if (update) writeFileSync(lock, contents);
  else if (readFileSync(lock, "utf8") !== contents)
    throw Error("Word packs changed. Review the edits and run make packs.");
  return packs;
}
if (require.main === module) checkPacks(process.argv[2] === "--update");
module.exports = { catalog, checkPacks };
