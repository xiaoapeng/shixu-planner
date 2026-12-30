import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failed = [];
await studio(
  (p) => {
    p.to = "2028-12-31";
    Object.assign(p.rootTasks[0], {
      start: "2027-01-04",
      owner: "p2",
      days: 120,
    });
  },
  async ({ page, dialog, row, btn, read }) => {
    const bar = row("a").locator(".studioBar");
    const ruler = dialog.locator("[data-axis-ruler]");
    await dialog.getByLabel("休息日").check();
    for (const width of [
      320, 350, 375, 390, 414, 430, 510, 568, 640, 768, 932,
    ]) {
      await page.setViewportSize({ width, height: 844 });
      for (const offset of [0.1, 1.2, 3]) {
        await btn("全局").tap();
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        const rect = await bar.boundingBox(),
          x = rect.x + rect.width - offset,
          y = rect.y + rect.height / 2;
        const hit = await page.evaluate(
          ([x, y]) => !!document.elementFromPoint(x, y)?.closest(".studioBar"),
          [x, y],
        );
        if (!hit) continue;
        const cell = await ruler.getAttribute("data-cell");
        await page.touchscreen.tap(x, y);
        const state = await ruler.evaluate((e) => ({ ...e.dataset }));
        if (state.first === "2027-01-01" && state.last === "2028-12-31")
          continue;
        console.log({
          width,
          x,
          right: rect.x + rect.width,
          offset,
          cell,
          last: state.last,
        });
        if (state.last < "2027-04-01") failed.push([width, offset, state.last]);
      }
    }
    assert.equal((await read()).revision, 2);
    assert.deepEqual(failed, []);
  },
);
