import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failed = [];
await studio(
  (p) => {
    p.marks = Array.from({ length: 25 }, (_, i) => ({
      id: "m" + i,
      name: "节点" + (i + 1) + "交付前置依赖和系统验收",
      date: "2027-03-24",
      color: i % 3,
    }));
  },
  async ({ page, dialog, btn, read }) => {
    const before = await read();
    await btn("全局").tap();
    const resize = async (width, height) => {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
    };
    const label = dialog.locator(".studioMarks .studioScaleLabel").first(),
      panel = dialog.locator(".studioScaleDetail");
    for (const [wide, narrow] of [
      [844, 390],
      [932, 430],
      [667, 375],
    ]) {
      await resize(wide, narrow);
      await label.tap();
      await panel.waitFor();
      const box = await panel.boundingBox();
      if (page.context().browser().browserType().name() === "chromium") {
        const c = await page.context().newCDPSession(page);
        const swipe = async (type, dy) =>
          c.send("Input.dispatchTouchEvent", {
            type,
            touchPoints:
              type === "touchEnd"
                ? []
                : [{ x: box.x + 50, y: box.y + box.height - 12 - dy }],
          });
        await swipe("touchStart", 0);
        for (let i = 1; i <= 6; i++) await swipe("touchMove", i * 10);
        await swipe("touchEnd", 60);
        await page.waitForFunction(
          () => document.querySelector(".studioScaleDetail")?.scrollTop > 0,
          null,
          { timeout: 2000 },
        );
        await c.detach();
      }
      await resize(narrow, wide);
      const rotated = (await panel.count()) ? await panel.boundingBox() : null;
      console.log({ wide, narrow, box, rotated });
      if (rotated && rotated.x + rotated.width > narrow + 1) failed.push(wide);
      if (rotated) await label.press("Escape");
      await panel.waitFor({ state: "hidden" });
    }
    assert.equal((await read()).revision, before.revision);
    assert.deepEqual(failed, []);
  },
);
