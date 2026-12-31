import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const fails = [];
const narrow = !!process.env.STUDIO_EDGE_NARROW;
await studio(
  (p, data) => {
    p.from = narrow ? "2027-04-26" : "2027-01-01";
    p.to = "2028-12-31";
    p.rootTasks[0].owner = "p0";
    const dates = ["2027-12-30", "2028-12-29"];
    data.projects.push({
      ...p,
      id: "q",
      name: "其他",
      rootTasks: dates.flatMap((start, i) =>
        Array.from(
          { length: Number(process.env.STUDIO_PEAK_COUNT || 1) },
          (_, j) => ({
            ...p.rootTasks[0],
            id: "ext" + i + "_" + j,
            start,
            days: j ? 1 : 0.73,
            rate: j ? 1 : 0.73,
          }),
        ),
      ),
    });
    p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
  },
  async ({ page, dialog, row, btn, read }) => {
    await row("a").locator(".studioName").click();
    await dialog.getByLabel("批次起点").fill("");
    await btn("全局").click();
    for (const width of [
      Number(process.env.STUDIO_EDGE_WIDTH || (narrow ? 320 : 600)),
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
      const stats = await dialog.evaluate((root) => {
        const ticks = [...root.querySelectorAll("[data-studio-zoom]")],
          low = [...root.querySelectorAll("[data-studio-balance]")];
        return low.map((b, i) => {
          const t = ticks[i].getBoundingClientRect(),
            r = b.getBoundingClientRect();
          const v = b.querySelector("small")?.getBoundingClientRect();
          const style = getComputedStyle(b);
          return [
            b.dataset.studioBalance,
            t.width,
            r.width,
            t.x - r.x,
            r.height,
            style.minWidth,
            v?.width,
            b.scrollHeight,
            b.clientHeight,
          ];
        });
      });
      const bad = stats.filter(
        ([, tw, bw, x]) => Math.abs(tw - bw) > 1 || Math.abs(x) > 1,
      );
      console.log(JSON.stringify(stats));
      const state = await dialog.evaluate((root) => {
        const head = [...root.querySelectorAll("[data-studio-zoom]")],
          low = [...root.querySelectorAll("[data-studio-balance]")],
          idx = low.length - 1;
        const h = head[idx].getBoundingClientRect(),
          b = low[idx].getBoundingClientRect(),
          x = h.left + 1.5,
          y = b.top + b.height / 2;
        const actual = document.elementFromPoint(x, y).closest("button");
        return {
          x,
          y,
          header: head[idx].title,
          expected: low[idx].title,
          actual: actual?.title,
          day: low[idx].dataset.studioBalance,
        };
      });
      if (process.env.WB_MOBILE === "1")
        await page.touchscreen.tap(state.x, state.y);
      else await page.mouse.click(state.x, state.y);
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const axis = dialog.locator("[data-axis-ruler]");
      console.log(
        JSON.stringify({
          ...state,
          first: await axis.getAttribute("data-first"),
          last: await axis.getAttribute("data-last"),
        }),
      );
      if (
        bad.length ||
        state.day < (await axis.getAttribute("data-first")) ||
        state.day > (await axis.getAttribute("data-last"))
      )
        fails.push(width);
    }
    assert.equal((await read()).revision, 2);
  },
);
assert.deepEqual(fails, []);
