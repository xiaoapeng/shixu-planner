import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ seed, page, url, group }) => {
  await seed(sample());
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha" }),
  );
  await btn("特性树").click();
  await page.waitForURL(/view=tree/);
  await page.locator('[data-tree-id="at0"] .childName').click();
  const input = page.locator("dialog[open] input[maxlength='80']").first();
  await input.waitFor();
  const b = await input.boundingBox();
  await page.mouse.move(b.x + 12, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(1, b.y + b.height / 2, { steps: 10 });
  await page.mouse.up();
  console.log(
    "拖出后",
    await input.isVisible(),
    await page.getByRole("alertdialog").isVisible(),
  );
  assert.ok(await input.isVisible());
});
