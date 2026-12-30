import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failures = [];
if (!process.env.WB_ENGINE || process.env.WB_ENGINE === "chromium")
  for (const control of ["studioBar", "studioHandle"])
    for (const two of [false, true])
      await studio(
        (p) => {
          p.from = "2027-01-01";
          Object.assign(p.rootTasks[0], { start: p.from, owner: "p2" });
          p.studio = { order: [..."abcd"], fixed: [], batches: [["a"]] };
        },
        async ({ page, row, btn, read, dialog }) => {
          await page.setViewportSize({ width: 540, height: 844 });
          const wait = async () =>
            page.evaluate(
              () =>
                new Promise((r) =>
                  requestAnimationFrame(() => requestAnimationFrame(r)),
                ),
            );
          await wait();
          const cdp = await page.context().newCDPSession(page);
          const touch = async (phase, ...points) => {
            await cdp.send("Input.dispatchTouchEvent", {
              type: "touch" + phase,
              touchPoints: points,
            });
            await wait();
          };
          const src = await row("a")
            .locator("." + control)
            .boundingBox();
          const day = await dialog
            .locator('[data-studio-day="2027-01-06"]')
            .boundingBox();
          const x = src.x + src.width / 2,
            y = src.y + src.height / 2;
          const start = { x, y, id: 1 },
            destination = { x: day.x + day.width / 2, y, id: 1 };
          await touch("Start", start);
          await touch("Move", { ...start, x: x + (destination.x - x) * 0.4 });
          await touch("Move", destination);
          if (two) {
            const second = {
              x: destination.x + 69,
              y: day.y + day.height / 2,
              id: 2,
            };
            await touch("Start", destination, second);
            await touch("Move", destination, { ...second, x: second.x + 61 });
          }
          await touch("End");
          const changed = await btn("预览更改").isEnabled();
          const title = await row("a")
            .locator(".studioBar")
            .first()
            .getAttribute("title", { timeout: 900 })
            .catch(() => null);
          console.log({ control, two, changed, title });
          if (changed === two) failures.push(control + "-" + two);
          assert.equal((await read()).revision, 2);
          await cdp.detach();
        },
      );
assert.deepEqual(failures, []);
