import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.rootTasks[0].owner = "p0";
    p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
  },
  async ({ page, row, dialog, read }) => {
    page.setDefaultTimeout(7000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await row("a").locator(".studioName").click();
    const input = dialog.getByLabel("批次起点");
    await input.fill("2027-01-18");
    const day = "2027-01-06";
    const target = dialog.locator('[data-studio-day="' + day + '"]');
    await dialog.locator('[data-studio-day="2027-01-05"]').focus();
    await page.keyboard.press(
      process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab",
    );
    const where = () =>
      page.evaluate(() => {
        let a = document.activeElement;
        return [
          a.tagName,
          a.ariaLabel,
          a.closest("dialog")?.className,
          document.querySelectorAll("[data-studio-day]").length,
          document.querySelectorAll("[data-studio-zoom]").length,
        ];
      });
    console.log("initial", await where());
    assert.equal((await where())[1], day);
    const rect = await target.boundingBox();
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2;
    const hold = process.env.STUDIO_WHEEL_SPACE;
    if (hold) await page.keyboard.down("Space");
    await page.mouse.move(x, y);
    for (let i = 0; i < 4 && (await target.count()); i++) {
      await page.keyboard.down(
        process.env.STUDIO_WHEEL_META ? "Meta" : "Control",
      );
      await page.mouse.wheel(0, 100);
      await page.keyboard.up(
        process.env.STUDIO_WHEEL_META ? "Meta" : "Control",
      );
      await page.waitForTimeout(190);
      console.log(i, await where());
    }
    const after = await where();
    const hit = await page.evaluate(
      ({ x, y }) =>
        document.elementFromPoint(x, y).closest("button")?.ariaLabel,
      { x, y },
    );
    console.log({ hit });
    assert.ok(after[4] > 0);
    assert.equal(await input.inputValue(), "2027-01-18");
    if (process.env.STUDIO_WHEEL_BACK) {
      const low = !!process.env.STUDIO_WHEEL_LOW;
      const button = low
        ? dialog.locator("[data-studio-balance]").first()
        : dialog.locator("[data-studio-zoom]").first();
      await button.focus();
      if (hold) {
        await page.keyboard.up("Space");
        await button.focus();
        await page.keyboard.down("Space");
      }
      const r = await button.boundingBox();
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      for (let i = 0; i < 6 && (await button.count()); i++) {
        const key = process.env.STUDIO_WHEEL_META ? "Meta" : "Control";
        await page.keyboard.down(key);
        await page.mouse.wheel(0, -100);
        await page.keyboard.up(key);
        await page.waitForTimeout(190);
      }
      if (hold) await page.keyboard.up("Space");
      const result = await where();
      console.log("reverse", result);
      assert.ok(result[3] > 0);
      assert.equal(result[2], "planningStudio");
    } else {
      if (hold) {
        await page.keyboard.up("Space");
        assert.equal(await input.inputValue(), "2027-01-18");
      }
      await page.keyboard.press("Enter");
      await page.waitForTimeout(120);
      console.log("enter", await where(), await input.inputValue());
      assert.equal(after[2], "planningStudio");
      assert.equal((await where())[3] > 0, true);
    }
    assert.equal(await input.inputValue(), "2027-01-18");
    assert.equal((await read()).revision, 2);
  },
);
