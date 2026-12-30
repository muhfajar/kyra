import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const catalog = "services/api/internal/catalog/";
export const selected = ["animals", "music"];
export function allowed(locale, ids = selected) {
  return ids.flatMap((id) =>
    JSON.parse(readFileSync(catalog + locale + "/" + id + ".json", "utf8")),
  );
}
export async function chooseCategories(page, action, locale) {
  const el = (id) => page.getByTestId(id);
  const all = readdirSync(catalog + locale).filter((name) =>
    name.endsWith(".json"),
  );
  await el("categories").click();
  const checked = page.getByRole("checkbox", { checked: true });
  assert.equal(await checked.count(), all.length);
  await el("category-music").press("Space");
  assert.equal(await checked.count(), all.length - 1);
  await el("categories-clear").click();
  assert.ok(await el(action).isDisabled());
  await el("categories-all").click();
  assert.equal(await checked.count(), all.length);
  await el("categories-clear").click();
  for (const id of selected) await el("category-" + id).click();
  assert.equal(await checked.count(), selected.length);
  assert.ok(
    (await el("category-summary").innerText()).includes(
      String(allowed(locale).length),
    ),
  );
  assert.ok(await el(action).isEnabled());
  await page.evaluate(() =>
    document
      .querySelector("[data-testid=categories]")
      .scrollIntoView({ block: "start" }),
  );
  // Capture the checkmarks after the entrance animation finishes.
  await page.waitForFunction(() =>
    [
      ...document.querySelectorAll('[role="checkbox"][aria-checked="true"]'),
    ].every((box) =>
      [...box.querySelectorAll("*")].every(
        (child) => getComputedStyle(child).opacity === "1",
      ),
    ),
  );
  await page.screenshot({
    path: ".local/screens/categories-" + action + ".png",
  });
}
