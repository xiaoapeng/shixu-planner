import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failed = [];
await studio(
  (p) => {
    p.from = "2027-01-02";
    p.to = "2027-01-31";
    const [a, b] = p.rootTasks;
    Object.assign(a, { owner: "p2", start: p.from, actual: "2027-01-03" });
    Object.assign(b, {
      owner: "p0",
      start: "2027-01-11",
      actual: "2027-01-12",
      predecessors: [{ id: "a", type: "FF", lag: 0 }],
    });
  },
  async ({ page, btn, dialog, read }) => {
    await btn("全局").click();
    const line = dialog.locator("[data-studio-edge] .wire");
    for (const width of [
      320, 360, 375, 383, 388, 390, 392, 394, 396, 398, 400, 402, 405, 414, 430,
      540, 820,
    ]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
          ),
      );
      const result = await line.evaluate((el) => {
        const hit = el.parentNode.querySelector(".hit");
        const matrix = el.getScreenCTM();
        let missed = 0,
          n = 0,
          max = 0,
          run = 0,
          first;
        for (let i = 1; i < el.getTotalLength() - 1; i += 0.5) {
          const p = el.getPointAtLength(i),
            q = p.matrixTransform(matrix);
          n++;
          if (!hit.isPointInStroke(p)) {
            missed++;
            run++;
            max = Math.max(run, max);
            first ??= [q.x, q.y];
          } else run = 0;
        }
        return {
          n,
          missed,
          max,
          first,
          wire: el.getAttribute("d"),
          hit: hit.getAttribute("d"),
        };
      });
      if (result.missed) failed.push({ width, ...result });
    }
    assert.equal((await read()).revision, 2);
  },
  "2027-02-03",
);
console.log(failed.slice(0, 3));
assert.equal(failed.length, 0);
