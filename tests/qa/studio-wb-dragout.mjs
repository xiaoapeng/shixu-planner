import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  () => {},
  async ({ page, row, dialog, btn, order }) => {
    const handle = row("d").locator(".studioRank");
    const drag = async (cancel) => {
      const start = await handle.boundingBox();
      const end = await btn("退出沉浸排期").boundingBox();
      await page.mouse.move(start.x + 10, start.y + 10);
      await page.mouse.down();
      await page.mouse.move(end.x + 10, end.y + 10, { steps: 10 });
      if (cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
      console.log(
        cancel ? "Esc 取消" : "在退出按钮松手",
        await order(),
        await dialog.isVisible(),
      );
    };
    const original = await order();
    await drag(true);
    assert.deepEqual(await order(), original);
    await drag(false);
    assert.deepEqual(await order(), original, "放开位置已经离开任务区");
  },
);
