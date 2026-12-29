import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ seed, read, page, url, group }) => {
  await seed(sample());
  await page.goto(
    url + "/?" + new URLSearchParams({ group, project: "alpha", view: "tree" }),
  );
  await page.locator('[data-tree-id="at0"] .treeGrip').click();
  const dlg = page.getByRole("dialog");
  const btn = (name) => dlg.getByRole("button", { name, exact: true });
  await btn("拆分").click();
  const days = dlg.getByLabel("第一项工作量（人日）");
  await days.fill("1.25");
  const held = Promise.withResolvers();
  await page.route("**/api/plan", async (route) => {
    if (route.request().postDataJSON()?.op === "save") await held.promise;
    await route.continue();
  });
  const sent = page.waitForRequest(
    (req) =>
      req.url().endsWith("/api/plan") && req.postDataJSON()?.op === "save",
  );
  let edited = false;
  try {
    await btn("确认拆分").click();
    await sent;
    if (
      (await days.isEditable()) &&
      !(await days.evaluate((el) => !!el.closest("[inert]")))
    ) {
      await days.fill("1.75");
      edited = (await days.inputValue()) === "1.75";
    }
  } finally {
    held.resolve();
  }
  await dlg.waitFor({ state: "hidden" });
  const parts = (await read()).data.projects[0].features
    .find((f) => f.id === "at0")
    .tasks.map((t) => t.days);
  console.log({ edited, parts });
  assert.deepEqual(parts, [1.25, 2.75]);
  assert.equal(edited, false);
});
