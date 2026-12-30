import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  () => {},
  async ({ page, row, order, btn }) => {
    const rank = (id) => row(id).locator(".studioRank");
    await rank("a").press("ArrowDown");
    const src = await rank("c").boundingBox(),
      target = await rank("d").boundingBox();
    await page.mouse.move(src.x + 10, src.y + 10);
    await page.mouse.down();
    await page.keyboard.press("Control+z");
    await page.mouse.move(target.x + 10, target.y + 10, { steps: 10 });
    console.log("拖动时可撤销", await btn("撤销").isEnabled());
    const mid = await order();
    console.log("松手前", mid);
    await page.mouse.up();
    const after = await order();
    console.log("松手后", after);
    if (mid[0] === "a")
      assert.equal(after[0], "a", "拖动松手恢复了已经撤销的改动");
  },
);
