import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const n = Number(process.env.STUDIO_WIRE_ROWS || 12);
const mobile = process.env.WB_MOBILE !== "0";
process.env.WB_MOBILE = mobile ? "1" : "0";
await studio(
  (p) => {
    p.rootTasks = Array.from({ length: n }, (_, i) => ({
      id: i ? "r" + i : "a",
      name: "工序" + i,
      owner: "p0",
      days: 0.01,
      rate: 0.01,
      start: i === n - 2 ? "2027-03-31" : "2027-03-12",
    }));
  },
  async ({ page, dialog, row, btn, read }) => {
    const before = await read();
    const axis = dialog.locator("[data-axis-ruler]");
    const failed = [];
    for (const [id, date] of [
      ["r" + (n - 1), "2027-03-12"],
      ["r" + (n - 2), "2027-03-31"],
    ]) {
      await btn("全局").click();
      if (!mobile && process.env.STUDIO_WIRE_WHEEL) {
        await page.mouse.move(160, 360);
        await page.mouse.wheel(0, n * 80);
        await page.waitForFunction(() => {
          const v = document.querySelector(".studioView");
          return v.scrollHeight - v.clientHeight - v.scrollTop < 2;
        });
      } else {
        await dialog
          .locator(".studioView")
          .evaluate((v) => (v.scrollTop = v.scrollHeight));
      }
      // Compare the same tap while the native overlay is visible and after fading.
      if (process.env.STUDIO_WIRE_DELAY)
        await page.waitForTimeout(Number(process.env.STUDIO_WIRE_DELAY));
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const bar = row(id).locator(".studioBar");
      const point = await bar.evaluate((b) => {
        const box = b.getBoundingClientRect();
        const x = Math.round(box.left + box.width / 2),
          y = Math.round(box.top + box.height / 2);
        const view = b.closest(".studioView");
        const hits = [];
        for (let k = Math.ceil(box.left); k < box.right; k++)
          if (document.elementFromPoint(k, y)?.closest(".studioBar") === b)
            hits.push(k);
        return {
          x,
          y,
          hits,
          target: document.elementFromPoint(x, y)?.className,
          vertical: view.scrollHeight > view.clientHeight,
        };
      });
      if (mobile) await page.touchscreen.tap(point.x, point.y);
      else await page.mouse.click(point.x, point.y);
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const [first, last] = await axis.evaluate((a) => [
        a.dataset.first,
        a.dataset.last,
      ]);
      console.log({ n, mobile, id, date, point, first, last });
      if (
        !point.hits.length ||
        first > date ||
        last < date ||
        first === "2027-01-01"
      )
        failed.push(id);
    }
    assert.equal((await read()).revision, before.revision);
    assert.deepEqual(failed, []);
  },
);
