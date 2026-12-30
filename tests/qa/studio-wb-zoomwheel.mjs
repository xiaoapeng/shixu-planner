import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const day = "2027-01-06";
const failed = [];
for (const key of ["Control", "Meta"])
  for (const surface of ["日期", "任务", "余量", "依赖"])
    await studio(
      (p) => {
        Object.assign(p.rootTasks[0], { owner: "p2", start: day, days: 0.34 });
        Object.assign(p.rootTasks[1], {
          owner: "p2",
          start: "2027-01-07",
          predecessors: [{ id: "a", lag: 0 }],
        });
      },
      async ({ page, row, dialog, btn, read }) => {
        await row("a").locator(".studioName").click();
        const header = dialog.locator('[data-studio-day="' + day + '"]');
        const target =
          surface === "日期"
            ? header
            : surface === "余量"
              ? dialog.locator('.studioBalance [title^="' + day + '"]')
              : surface === "任务"
                ? row("a").locator(".studioBar")
                : dialog.locator("[data-studio-edge] .hit");
        const { x, y } = await target.evaluate((el) => {
          const r = el.getBoundingClientRect();
          if (el.matches(".hit")) {
            for (let i = 2; i < el.getTotalLength(); i += 0.5) {
              const p = el
                .getPointAtLength(i)
                .matrixTransform(el.getScreenCTM());
              if (
                document.elementFromPoint(Math.floor(p.x), Math.floor(p.y)) ===
                el
              )
                return { x: Math.floor(p.x), y: Math.floor(p.y) };
            }
          }
          return {
            x: Math.floor(r.x + r.width / 2),
            y: Math.floor(r.y + r.height / 2),
          };
        });
        const under = async () =>
          dialog.locator("[data-studio-day]").evaluateAll(
            (es, x) =>
              es.find((e) => {
                const b = e.getBoundingClientRect();
                return b.left <= x && x < b.right;
              })?.dataset.studioDay,
            x,
          );
        const before = await under();
        assert.equal(before, day);
        const hit = await page.evaluate(
          ({ x, y }) => document.elementFromPoint(x, y).getAttribute("class"),
          { x, y },
        );
        await page.mouse.move(x, y);
        await page.keyboard.down(key);
        await page.mouse.wheel(0, -100);
        await page.keyboard.up(key);
        await page.waitForFunction(
          () => document.querySelectorAll("[data-studio-day]").length !== 21,
          null,
          { timeout: 2200 },
        );
        const after = await under();
        console.log({ key, surface, before, after, hit });
        if (before !== after) failed.push([key, surface, before, after]);
        assert.equal((await read()).revision, 2);
        assert.ok(await btn("预览更改").isDisabled());
      },
    );
assert.deepEqual(failed, []);
