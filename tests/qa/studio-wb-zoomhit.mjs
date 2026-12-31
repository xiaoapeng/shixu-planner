import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
// A month jump now retains zoom. Start each edge at the same scale.
for (const x of [993, 994, 1131, 1132])
  await studio(
    (p) => {
      p.rootTasks[0].owner = "p2";
    },
    async ({ page, row, dialog, btn, read }) => {
      await page.setViewportSize({ width: 1440, height: 844 });
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("休息日").setChecked(true);
      const input = dialog.getByLabel("批次起点"),
        axis = dialog.locator("[data-axis-ruler]");
      // Chromium scales synthetic wheel deltas by the emulated display ratio.
      // Deliver the same CSS delta even at 3x, above the wheel threshold.
      const ratio = await page.evaluate(() => window.devicePixelRatio);

      await btn("下月").click();
      await dialog.getByLabel("排期月份").fill("2027-01");
      await dialog.locator('[data-studio-day="2027-01-31"]').waitFor();
      const box = await axis.boundingBox(),
        y = Math.floor(box.y + box.height - 13);
      const click = async () => {
        await page.mouse.click(x, y);
        return input.inputValue();
      };
      const before = await click();
      await page.mouse.wheel(0, -90 * ratio);
      await page.waitForFunction(
        () =>
          document.querySelector("[data-axis-ruler]").dataset.first !==
          "2027-01-01",
      );
      assert.equal(await input.inputValue(), before);
      const after = await click();
      console.log({ x, y, before, after });
      if (before !== after) failed.push(x);
      assert.equal((await read()).revision, 2);
    },
  );
assert.deepEqual(failed, []);
