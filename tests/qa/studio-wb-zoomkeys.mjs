import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const overlap = !!process.env.STUDIO_KEYS_OVERLAP;
const failures = [];
for (const control of [".studioBar", ".studioHandle"])
  for (const width of [430, 390]) {
    await studio(
      (p, data) => {
        p.from = "2027-01-29";
        p.to = "2027-02-04";
        data.calendar["2027-02-01"] = false;
        Object.assign(p.rootTasks[0], {
          owner: "p2",
          start: overlap ? "2027-02-03" : p.to,
          days: overlap ? 2 : 1,
        });
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      },
      async ({ page, row, dialog, btn, read }) => {
        await page.setViewportSize({ width, height: 844 });
        await row("a").locator(".studioName").click();
        await btn("全局").click();
        await row("a").locator(control).focus();
        const dates = [];
        for (let i = 0; i < 2; i++) {
          await page.keyboard.press("ArrowRight");
          await page.evaluate(
            () =>
              new Promise((r) =>
                requestAnimationFrame(() => requestAnimationFrame(r)),
              ),
          );
          const state = await dialog.evaluate((el) => {
            const axis = el.querySelector("[data-axis-ruler]");
            return {
              ...axis.dataset,
              focus: document.activeElement.className,
              overview: !!el.querySelector(".studioOverview"),
            };
          });
          dates.push(await dialog.getByLabel("批次起点").inputValue());
          console.log(JSON.stringify({ control, width, i, dates, state }));
        }
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const saved = (await read()).data.projects[0].rootTasks[0].start;
        if (saved !== (overlap ? "2027-02-05" : "2027-02-08"))
          failures.push({ width, control, dates, saved });
      },
      "2027-01-29",
    );
  }
assert.deepEqual(failures, []);
