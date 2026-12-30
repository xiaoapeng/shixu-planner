import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const touch = !!process.env.STUDIO_SAME_TOUCH;
if (touch) process.env.WB_MOBILE = "1";
const failures = [];
const date = "2027-01-06";
for (const end of ["2027-01-10", "2027-01-08"])
  for (const cross of [false, true])
    await studio(
      (p) => {
        p.from = "2027-01-04";
        p.to = end;
        Object.assign(p.rootTasks[0], { owner: "p2", start: date });
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      },
      async ({ page, dialog, row, btn, read }) => {
        if (touch) await page.setViewportSize({ width: 1024, height: 844 });
        await dialog.getByLabel("休息日").check();
        await btn("全局").click();
        const bar = await row("a").locator(".studioBar").boundingBox();
        const d = await dialog
          .locator('[data-studio-day="' + date + '"]')
          .boundingBox();
        const y = bar.y + bar.height / 2;
        const x = d.x + d.width * (cross ? 0.8 : 0.2),
          to = d.x + d.width * (cross ? 1.2 : 0.8);
        assert.ok(
          await row("a")
            .locator(".studioBar")
            .evaluate(
              (b, { x, y }) => b.contains(document.elementFromPoint(x, y)),
              { x, y },
            ),
        );
        if (touch) {
          const c = await page.context().newCDPSession(page);
          const point = (type, px) =>
            c.send("Input.dispatchTouchEvent", {
              type,
              touchPoints: px ? [{ x: px, y, id: 1 }] : [],
            });
          await point("touchStart", x);
          for (let i = 1; i <= 6; i++)
            await point("touchMove", x + ((to - x) * i) / 6);
          await point("touchEnd");
          await c.detach();
        } else {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(to, y, { steps: 6 });
          await page.mouse.up();
        }
        const changed = await btn("预览更改").isEnabled();
        if (changed) {
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
        }
        const latest = await read(),
          saved = latest.data.projects[0].rootTasks[0].start;
        console.log({ end, cross, x, to, changed, saved });
        if (changed !== cross || saved !== (cross ? "2027-01-07" : date))
          failures.push({ end, cross, saved });
      },
    );
assert.deepEqual(failures, []);
