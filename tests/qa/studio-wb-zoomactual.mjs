import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const actual = "2027-02-01",
  target = "2027-02-02",
  prior = "2027-01-11";
const failed = [];
const hidden = process.env.STUDIO_ACTUAL_HIDDEN === "1";
for (const gate of [true, false])
  await studio(
    (p, data) => {
      if (hidden) data.calendar[actual] = false;
      const [a, b, c] = p.rootTasks;
      Object.assign(a, {
        owner: "p2",
        start: prior,
        ...(gate
          ? {
              days: 1.2,
              delivery: {
                unit: "work",
                testDays: 2,
                strategy: "custom",
                repair: 0.2,
                profile: [0.1, 0.1],
                actual,
              },
            }
          : { actual }),
      });
      Object.assign(b, {
        owner: "p0",
        start: target,
        predecessors: [
          { id: "a", lag: 0, ...(gate ? { gate: "release" } : {}) },
        ],
      });
      Object.assign(c, { owner: "p2", start: "2027-02-03" });
      p.studio = { order: [..."acbd"], batches: [["a", "c"]], fixed: [] };
    },
    async ({ page, btn, dialog, row, read }) => {
      const before = await read();
      const month = dialog.getByLabel("排期月份");
      assert.equal(await month.inputValue(), "2027-02");
      if (hidden) await dialog.getByLabel("休息日").setChecked(false);
      const edges = dialog.locator("[data-studio-edge]");
      for (const folded of [false, true, false]) {
        if (folded) await btn("折叠A批").click();
        else if (await btn("展开A批").isVisible()) await btn("展开A批").click();
        const shown = await edges.count();
        const location = await edges.evaluateAll(
          (es, hidden) =>
            es.map((e) => {
              const b = e.querySelector("circle").getBoundingClientRect(),
                x = b.x + b.width / 2;
              // Hidden dates at the left boundary are inset by the radius
              // and one pixel so the entire circle stays on the timeline.
              if (hidden)
                return (
                  x -
                  document.querySelector(".studioDays").getBoundingClientRect()
                    .left
                );
              return [...document.querySelectorAll("[data-studio-day]")].find(
                (d) => {
                  const q = d.getBoundingClientRect();
                  return q.x <= x && q.right > x;
                },
              )?.dataset.studioDay;
            }),
          hidden,
        );
        console.log({ gate, folded, shown, location });
        if (
          shown !== 1 ||
          (hidden ? Math.abs(location[0] - 4) > 1 : location[0] !== actual)
        )
          failed.push([gate, folded, shown]);
      }
      if (hidden) {
        const circle = edges.locator("circle");
        await circle.scrollIntoViewIfNeeded();
        const b = await circle.boundingBox();
        const x = b.x + b.width / 2,
          y = b.y + b.height / 2;
        if (process.env.WB_MOBILE === "1") await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        const pair = await dialog.locator(".studioPair").innerText();
        assert.match(pair, /任务a.*→.*任务b/);
        assert.equal(pair.includes("开发准出"), gate);
        await page.keyboard.press("Escape");
      }
      await btn("全局").click();
      assert.equal(await edges.count(), 1);
      await btn("依赖 1").click();
      const text = await dialog.locator(".studioPair").innerText();
      console.log({ text });
      await page.keyboard.press("Escape");
      await row("a").waitFor();
      assert.equal((await read()).revision, before.revision);
    },
    "2027-02-04",
  );
assert.deepEqual(failed, []);
