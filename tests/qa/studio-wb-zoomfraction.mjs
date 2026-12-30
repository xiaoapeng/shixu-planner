import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const offset of [1, 0])
  await studio(
    (p, data) => {
      p.rootTasks[0].owner = "p2";
      data.calendar = { "2027-01-23": true };
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
    },
    async ({ page, btn, dialog, row, read }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("休息日").setChecked(true);
      const src = await row("a").locator(".studioHandle").boundingBox();
      const dest = await dialog
        .locator('[data-studio-day="2027-01-23"]')
        .boundingBox();
      const x = Math.round(dest.x) + offset,
        y = src.y + src.height / 2;
      await page.mouse.click(x, dest.y + dest.height / 2);
      const start = dialog.getByLabel("批次起点");
      const clicked = await start.inputValue();
      await start.fill("2027-01-04");
      await page.mouse.move(src.x + src.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 6 });
      await page.mouse.up();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const saved = (await read()).data.projects[0].rootTasks[0].start;
      console.log({ offset, dest, x, clicked, saved });
      if (clicked !== saved) failures.push({ offset, clicked, saved });
    },
  );
assert.deepEqual(failures, []);
