import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-04" });
  },
  async ({ page, row }) => {
    await page.setViewportSize({ width: 740, height: 640 });
    const bar = row("a").locator(".studioBar");
    await bar.focus();
    for (let i = 0; i < 15; i++) await page.keyboard.press("ArrowRight");
    const box = await bar.boundingBox();
    console.log(box, await bar.getAttribute("title"));
    assert.equal(
      await bar.evaluate((el) => document.activeElement === el),
      true,
    );
    assert.ok(
      box.x >= 0 && box.x + box.width <= page.viewportSize().width,
      "键盘移动后目标不可见",
    );
  },
);
