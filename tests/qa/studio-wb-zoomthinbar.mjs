import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const mobile = process.env.WB_MOBILE === "1";
const start = "2027-01-04",
  end = "2027-01-15";
const folded = !!process.env.STUDIO_THIN_FOLD;
const last = !!process.env.STUDIO_THIN_LAST;
const mark =
  process.env.STUDIO_THIN_MARK || (last ? "2016-01-01" : "2037-12-31");
await studio(
  (p) => {
    p.from = start;
    p.to = end;
    p.marks = [{ id: "m", date: mark, name: "跨期", color: 1 }];
    Object.assign(p.rootTasks[0], { owner: "p0", start, days: 10 });
    if (folded) {
      p.rootTasks[0].days = 5;
      Object.assign(p.rootTasks[1], {
        owner: "p0",
        start: "2027-01-11",
        days: 5,
      });
    }
    p.studio = {
      order: [..."abcd"],
      batches: folded ? [["a", "b"]] : [["a"]],
      fixed: [],
    };
  },
  async ({ btn, row, dialog, page, read }) => {
    const axis = dialog.locator("[data-axis-ruler]");
    const bounds = () =>
      axis.evaluate((el) => [
        el.dataset.first,
        el.dataset.last,
        el.dataset.cell,
      ]);
    if (folded) await btn("折叠A批").click();
    if (process.env.STUDIO_THIN_REST) await dialog.getByLabel("休息日").check();
    const missed = [];
    for (const [side, want] of [
      ["start", start],
      ["end", end],
    ]) {
      await btn("全局").click();
      const before = await bounds();
      const bar = row("a").locator(".studioBar");
      const r = await bar.boundingBox();
      const x =
          side === "start"
            ? Math.ceil(r.x + 0.4)
            : Math.floor(r.x + r.width - 0.4),
        y = Math.round(r.y + r.height / 2);
      assert.ok(
        await bar.evaluate(
          (el, [x, y]) => el.contains(document.elementFromPoint(x, y)),
          [x, y],
        ),
      );
      if (mobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const after = await bounds();
      console.log(
        JSON.stringify({
          side,
          mark,
          before,
          x,
          offset: x - r.x,
          width: r.width,
          after,
          want,
        }),
      );
      assert.notDeepEqual(after, before);
      if (!(after[0] <= want && want <= after[1])) missed.push(side);
      else {
        const day = dialog.locator('[data-studio-day="' + want + '"]');
        assert.ok(
          await day.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return el.contains(
              document.elementFromPoint(r.x + r.width / 2, r.bottom - 12),
            );
          }),
          want,
        );
      }
      assert.ok(await btn("预览更改").isDisabled());
    }
    assert.equal((await read()).revision, 2);
    assert.deepEqual(missed, []);
  },
  start,
);
