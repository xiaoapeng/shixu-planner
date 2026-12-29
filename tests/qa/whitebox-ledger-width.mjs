import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
await withGroup(async ({ seed, page, group, url }) => {
  const data = sample(),
    p = data.projects[0];
  data.projects = [p];
  p.features = [];
  p.rootTasks = ["interface" + "W".repeat(56), "交付验收", "交付验收"].map(
    (name, i) => ({
      id: "leaf" + i + "x".repeat(68),
      name,
      owner: "p0",
      days: 1,
      rate: 1,
      start: "2027-01-04",
    }),
  );
  await seed(data);
  await page.goto(
    url +
      "/?" +
      new URLSearchParams({ group, project: "alpha", view: "review" }),
  );
  for (const query of ["interface", "交付验收"]) {
    const row = page.locator(".rvRow").filter({ hasText: query }).first();
    await row.locator("summary").click();
    await row.getByRole("button", { name: "登记实际投入" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.locator(".workLedger[open]").waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 760 });
      await dlg.evaluate((el) => (el.scrollLeft = 0));
      const dims = await dlg.evaluate((el) => ({
        overflow: el.scrollWidth - el.clientWidth,
        offscreen: Math.round(
          el.querySelector("header button").getBoundingClientRect().right -
            el.getBoundingClientRect().right,
        ),
        width: el.querySelector("h2").clientWidth,
      }));
      console.log(query, width, dims);
      if (dims.overflow > 1 || dims.offscreen > 1) process.exitCode = 1;
    }
    await page.keyboard.press("Escape");
    await dlg.waitFor({ state: "hidden" });
  }
  assert.equal(await page.locator("[data-draft]").count(), 0);
});
