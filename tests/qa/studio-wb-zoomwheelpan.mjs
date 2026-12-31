import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const day = "2027-01-06";
const failures = [];
const shift = !!process.env.STUDIO_WHEEL_SHIFT;
const width = Number(process.env.STUDIO_WHEEL_WIDTH || 0);
for (const surface of ["日期", "任务", "余量", "依赖"])
  await studio(
    (p) => {
      if (width)
        for (let i = 0; i < 12; i++)
          p.rootTasks.push({
            ...p.rootTasks[3],
            id: "t" + i,
            name: "工序" + i,
          });
      Object.assign(p.rootTasks[0], { owner: "p2", start: day, days: 0.34 });
      Object.assign(p.rootTasks[1], {
        owner: "p2",
        start: "2027-01-07",
        predecessors: [{ id: "a", lag: 0 }],
      });
    },
    async ({ page, row, dialog, read, btn }) => {
      if (width) await page.setViewportSize({ width, height: 844 });
      await row("a").locator(".studioName").click();
      if (width)
        await dialog.locator(".studioView").evaluate(async (v) => {
          for (let i = 0; i < 3; i++)
            await new Promise((r) => requestAnimationFrame(r));
          v.scrollLeft = 55;
          await new Promise((r) => requestAnimationFrame(r));
        });
      const axis = dialog.locator("[data-axis-ruler]");
      const target =
        surface === "日期"
          ? dialog.locator('[data-studio-day="' + day + '"]')
          : surface === "任务"
            ? row("a").locator(".studioBar")
            : surface === "余量"
              ? dialog.locator('.studioBalance [title^="' + day + '"]')
              : dialog.locator("[data-studio-edge] .hit");
      const point = await target.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const pos = el.matches(".hit")
          ? el.getPointAtLength(6).matrixTransform(el.getScreenCTM())
          : { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        const x = Math.floor(pos.x),
          y = Math.floor(pos.y);
        const hit = document.elementFromPoint(x, y);
        return { x, y, matched: el.contains(hit), tag: hit.localName };
      });
      assert.ok(point.matched, JSON.stringify(point));
      const state = () =>
        axis.evaluate((a) => [
          a.dataset.first,
          a.dataset.last,
          a.closest(".studioView").scrollLeft,
        ]);
      const before = await state();
      const delta = await axis.evaluate((a) =>
        Math.round(Number(a.dataset.cell) * 2.3),
      );
      await page.mouse.move(point.x, point.y);
      await page.evaluate(() => {
        window.wheelReport = null;
        window.addEventListener(
          "wheel",
          (e) => {
            window.wheelReport = [
              e.deltaX,
              e.deltaY,
              e.shiftKey,
              e.defaultPrevented,
            ];
          },
          { once: true },
        );
      });
      if (shift) await page.keyboard.down("Shift");
      await page.mouse.wheel(shift ? 0 : delta, shift ? delta : 0);
      if (shift) await page.keyboard.up("Shift");
      await page.waitForFunction(() => window.wheelReport !== null);
      const event = await page.evaluate(async () => {
        for (let i = 0; i < 3; i++)
          await new Promise((r) => requestAnimationFrame(r));
        return window.wheelReport;
      });
      const after = await state();
      console.log(JSON.stringify({ surface, point, before, event, after }));
      if (width) assert.equal(before[2], 55);
      if (
        after[0] !== "2027-01-05" ||
        after[1] !== "2027-02-02" ||
        after[2] !== before[2]
      )
        failures.push(surface);
      assert.equal((await read()).revision, 2);
      assert.ok(await btn("预览更改").isDisabled());
    },
  );
assert.deepEqual(failures, []);
