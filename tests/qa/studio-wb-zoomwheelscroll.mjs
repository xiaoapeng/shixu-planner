import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    const [a, b] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: "2027-01-06" });
    Object.assign(b, {
      owner: "p0",
      start: "2027-01-07",
      predecessors: [{ id: "a", lag: 0 }],
    });
    for (let i = 0; i < 26; i++)
      p.rootTasks.push({ ...p.rootTasks[3], id: "t" + i, name: "工序" + i });
  },
  async ({ page, dialog, btn, row, read }) => {
    const view = dialog.locator(".studioView");
    const frame = () =>
      page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
    const state = () =>
      view.evaluate((v) => {
        const a = v.querySelector("[data-axis-ruler]");
        return [a.dataset.first, a.dataset.last, a.dataset.cell, v.scrollLeft];
      });
    await row("a").locator(".studioName").click();
    for (const global of [false, true]) {
      if (global) await btn("全局").click();
      for (const selector of [
        "[data-studio-edge] .hit",
        ".studioBalance [data-axis-overlay]",
        ".studioTimeline .studioBar",
      ]) {
        await view.evaluate((v) => (v.scrollTop = 0));
        await frame();
        const before = await state();
        const point = await dialog
          .locator(selector)
          .first()
          .evaluate((e) => {
            const b = e.getBoundingClientRect();
            const p = e.matches(".hit")
              ? e.getPointAtLength(5).matrixTransform(e.getScreenCTM())
              : { x: b.x + b.width / 2, y: b.y + b.height / 2 };
            const x = Math.round(p.x),
              y = Math.round(p.y);
            return { x, y, match: e.contains(document.elementFromPoint(x, y)) };
          });
        assert.ok(point.match, JSON.stringify({ global, selector, point }));
        await page.mouse.move(point.x, point.y);
        await page.mouse.wheel(0, 102);
        await page.waitForFunction(
          () => document.querySelector(".studioView").scrollTop > 0,
        );
        await frame();
        const after = await state();
        console.log({
          global,
          selector,
          top: await view.evaluate((v) => v.scrollTop),
        });
        assert.deepEqual(after, before);
      }
    }
    assert.equal((await read()).revision, 2);
    assert.ok(await btn("预览更改").isDisabled());
  },
);
