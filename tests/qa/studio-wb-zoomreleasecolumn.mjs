import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { workingDays } from "../../src/domain/plan.ts";
const touch = process.env.STUDIO_COLUMN_TOUCH === "1";
const handle = process.env.STUDIO_COLUMN_HANDLE === "1";
for (const [direction, from] of [
  [1, "2027-01-29"],
  [-1, "2027-01-29"],
  [-1, "2027-01-04"],
])
  await studio(
    (p, data) => {
      p.from = from;
      p.to = "2027-03-31";
      data.calendar = { "2027-01-30": true, "2027-02-01": false };
      Object.assign(p.rootTasks[0], { owner: "p2", days: 0.45 });
      p.studio = { order: [..."abcd"], batches: [], fixed: [] };
    },
    async ({ page, row, btn, dialog, read }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await row("a").locator(".studioName").click();
      if (from === "2027-01-04")
        await dialog.getByLabel("批次起点").fill("2027-01-29");
      await btn("全局").click();
      await btn("日").click();
      const bar = row("a").locator(handle ? ".studioHandle" : ".studioBar");
      await bar.hover();
      const view = dialog.locator(".studioView");
      if (direction < 0)
        await view.evaluate((v) => {
          v.scrollLeft = v.scrollWidth;
        });
      const start = await bar.boundingBox();
      const { left, right, offset } = await view.evaluate((v) => {
        const rect = v.getBoundingClientRect();
        return {
          left: rect.left + parseFloat(getComputedStyle(v).scrollPaddingLeft),
          right: rect.left + v.clientWidth,
          offset: v.scrollLeft,
        };
      });
      const y = start.y + start.height / 2;
      const cdp = touch ? await page.context().newCDPSession(page) : null;
      const send = (phase, x) =>
        cdp.send("Input.dispatchTouchEvent", {
          type: "touch" + phase,
          touchPoints: x === undefined ? [] : [{ id: 1, x, y }],
        });
      const center = start.x + start.width / 2;
      if (touch) await send("Start", center);
      else {
        await page.mouse.move(center, y);
        await page.mouse.down();
      }
      await view.evaluate((v) =>
        document.addEventListener(
          "pointerup",
          (ev) => {
            const hit = Array.from(
              v.querySelectorAll("[data-studio-day]"),
            ).find((el) => {
              const rect = el.getBoundingClientRect();
              return rect.left <= ev.clientX && rect.right > ev.clientX;
            });
            v.dataset.release = hit?.dataset.studioDay || "";
          },
          { once: true, capture: true },
        ),
      );
      const end = direction > 0 ? right - 9 : left + 7;
      if (touch) await send("Move", end);
      else await page.mouse.move(end, y, { steps: 5 });
      await page.waitForFunction(
        ({ direction, offset }) =>
          direction *
            (document.querySelector(".studioView").scrollLeft - offset) >=
          14,
        { direction, offset },
        { timeout: 3000 },
      );
      if (touch) await send("End");
      else await page.mouse.up();
      const hit = await view.getAttribute("data-release");
      console.log({ direction, left, right, offset, hit });
      assert.ok(hit);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const expected = workingDays(
        hit < from ? from : hit,
        latest.data.calendar,
        1,
      ).next().value;
      const a = latest.data.projects[0].rootTasks[0];
      console.log({ expected, actual: a.start });
      assert.equal(a.start, expected);
      assert.equal(latest.revision, 3);
    },
  );
