import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const n = Number(process.env.ROWS || 40),
  mobile = process.env.WB_MOBILE === "1";
await studio(
  (p) => {
    p.rootTasks = Array.from({ length: n }, (_, i) => ({
      ...p.rootTasks[0],
      id: i ? "r" + i : "a",
      name: "任务" + i,
    }));
  },
  async ({ page, read }) => {
    const revision = (await read()).revision,
      view = page.locator(".studioView");
    const settle = (n = 6) =>
      page.evaluate(async (n) => {
        while (n--) await new Promise(requestAnimationFrame);
      }, n);
    const measure = () =>
      view.evaluate((v) => ({
        focus:
          document.activeElement.className || document.activeElement.tagName,
        top: v.scrollTop,
        h: v.clientHeight,
        w: v.clientWidth,
      }));
    const results = [];
    for (const blur of [true, false]) {
      await page.setViewportSize({ width: mobile ? 390 : 1280, height: 800 });
      await view.evaluate((v) => (v.scrollTop = 0));
      await settle();
      const label = page.locator('[data-studio-task="a"] .studioName');
      if (mobile) await label.tap();
      else await label.click();
      if (blur) await page.evaluate(() => document.activeElement.blur());
      await settle();
      const start = await measure();
      const box = await view.boundingBox();
      if (mobile) {
        const c = await page.context().newCDPSession(page);
        for (let i = 0; i <= 12; i++) {
          await c.send("Input.dispatchTouchEvent", {
            type: i ? "touchMove" : "touchStart",
            touchPoints: [
              {
                x: box.x + 100,
                y: box.y + box.height - 110 - i * 16,
              },
            ],
          });
        }
        await settle(10);
        await c.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
        await c.detach();
      } else {
        await page.mouse.move(box.x + 100, box.y + box.height - 100);
        await page.mouse.wheel(0, 1160);
      }
      await settle(14);
      const before = await measure();
      await page.setViewportSize({ width: mobile ? 390 : 1280, height: 802 });
      await settle();
      const after = await measure();
      console.log(JSON.stringify({ n, mobile, blur, start, before, after }));
      assert.ok(before.top > 70);
      results.push([before.top, after.top]);
    }
    assert.equal((await read()).revision, revision);
    for (const [before, after] of results)
      assert.ok(
        Math.abs(before - after) < 3,
        "高度只增 2px 不应回到视口外旧焦点",
      );
  },
);
