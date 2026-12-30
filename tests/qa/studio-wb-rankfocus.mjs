import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    for (let i = 4; i < 240; i++)
      p.rootTasks.push({ ...p.rootTasks[0], id: "t" + i, name: "任务" + i });
  },
  async ({ page, row, order }) => {
    const handle = row("a").locator(".studioRank");
    await handle.focus();
    for (let i = 0; i < 35; i++) await page.keyboard.press("ArrowDown");
    const rank = (await order()).indexOf("a");
    const box = await handle.boundingBox();
    console.log(
      rank,
      box,
      await page.evaluate(() =>
        document.activeElement?.getAttribute("aria-label"),
      ),
    );
    assert.equal(rank, 35);
    assert.ok(
      box.y >= 0 && box.y + box.height <= page.viewportSize().height,
      "键盘调序后目标不可见",
    );
  },
);
