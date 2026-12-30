import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const require = createRequire(
  new URL("../apps/client/package.json", import.meta.url),
);
const Ajv = require("ajv");
const read = (name) =>
  JSON.parse(
    readFileSync(new URL("../contracts/v1/" + name + ".json", import.meta.url)),
  );
const spec = read("openapi");
const ajv = new Ajv({ strict: false });
export const validate = Object.fromEntries(
  Object.keys(spec.components.schemas).map((name) => [
    name,
    ajv.compile({
      components: spec.components,
      $ref: "#/components/schemas/" + name,
    }),
  ]),
);
const create = {
  displayName: "Host",
  game: "undercover",
  wordLocale: "en",
  mrWhite: false,
};
assert.ok(validate.Create(create));
assert.ok(
  validate.Create({
    ...create,
    categories: ["animals", "fruit-and-vegetables"],
  }),
);
for (const categories of [
  [],
  null,
  ["music", "music"],
  ["../music"],
  "animals",
]) {
  assert.ok(!validate.Create({ ...create, categories }));
}
assert.ok(!validate.Start({ expectedRevision: 6, categories: ["animals"] }));
const pub = read("public");
assert.ok(validate.PublicFrame(pub));
for (const seat of [1, 2]) {
  const frame = read("seat-" + seat);
  assert.ok(validate.SelfFrame(frame));
  assert.ok(!validate.PublicFrame(frame));
  assert.equal(frame.data.seat, seat);
}
for (const key of ["role", "vote", "token", "sid", "word"]) {
  const bad = structuredClone(pub);
  bad.data.members[0][key] = "private";
  assert.ok(!validate.PublicFrame(bad));
}
assert.ok(!validate.PublicFrame({ ...pub, v: 2 }));
assert.ok(!validate.Start({ expectedRevision: 6, actor: 1 }));
console.log("PASS closed v1 schemas and privacy fixtures");

const vectors = (name) =>
  JSON.parse(
    readFileSync(
      new URL("../fixtures/rules-v1/" + name + ".json", import.meta.url),
    ),
  );
const fixtureCheck = ajv.compile(vectors("schema"));
const traces = vectors("traces");
assert.ok(fixtureCheck(traces));
delete traces.cases[0].steps[0].expect.voters;
assert.ok(!fixtureCheck(traces));
assert.ok(
  !validate.Action({
    type: "vote",
    targetSeat: 2,
    actor: 1,
    expectedRevision: 9,
  }),
);
assert.ok(
  !validate.Action({ type: "advance", text: "secret", expectedRevision: 9 }),
);
assert.ok(
  validate.Action({ type: "vote", targetSeat: 2, expectedRevision: 9 }),
);
console.log("PASS v1 round vector and action schemas");

const dictionary = (lang) =>
  JSON.parse(
    readFileSync(
      new URL("../apps/client/src/" + lang + ".json", import.meta.url),
    ),
  );
const en = dictionary("en"),
  id = dictionary("id");
assert.deepEqual(Object.keys(en).sort(), Object.keys(id).sort());
const placeholders = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
for (const key of Object.keys(en)) {
  assert.ok(en[key].trim() && id[key].trim(), key);
  assert.deepEqual(placeholders(en[key]), placeholders(id[key]), key);
}
