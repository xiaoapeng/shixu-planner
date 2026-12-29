import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
const repeats = Number(process.env.WB_REPEAT || 10);
for (const count of (process.env.WB_ROWS || "199 200 201 500 2500")
  .split(" ")
  .map(Number)) {
  await withGroup(async ({ page, group, url, seed, read }) => {
    const data = sample(),
      [p] = data.projects;
    data.projects = [p];
    p.features = [];
    data.calendar = {};
    p.rootTasks = Array.from({ length: count }, (_, i) => ({
      id: "t" + i,
      name: "测试项目" + i,
      owner: "",
      days: 1,
      start: "",
      rate: 1,
    }));
    await seed(data);
    page.setDefaultTimeout(20000);
    await page.goto(
      url + "/?" + new URLSearchParams({ group, project: p.id, view: "tree" }),
    );
    const row = page.locator('[data-tree-id="t0"] .childName'),
      dialog = page.locator("dialog.planner");
    await row.waitFor();
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.hits = [];
      for (const type of ["pointerdown", "pointerup", "click"])
        document.addEventListener(
          type,
          (e) =>
            window.hits.push([
              type,
              e.target.tagName,
              e.target.className,
              e.target.closest(".childName") !== null,
              e.clientX,
              e.clientY,
            ]),
          true,
        );
    });
    let misses = 0;
    for (let i = 0; i < repeats; i++) {
      await page.waitForTimeout(300);
      await page.evaluate(() => (window.hits = []));
      if (process.env.WB_MOBILE === "1") await row.tap();
      else await row.click({ delay: Number(process.env.WB_PRESS || 0) });
      const hits = await page.evaluate(() => window.hits);
      if (!hits.some((h) => h[0] === "click" && h[3])) {
        await page.waitForTimeout(1200);
        if (!(await dialog.isVisible())) {
          console.log({ count, i, hits });
          misses++;
          continue;
        }
      }
      await dialog.waitFor();
      assert.equal(
        await dialog.locator('input[maxlength="80"]').first().inputValue(),
        "测试项目0",
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    }
    assert.equal((await read()).revision, 2);
    console.log({ count, repeats, misses });
    if (misses) process.exitCode = 1;
  });
}
