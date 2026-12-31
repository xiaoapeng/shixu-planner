import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const failures = [];
for (const width of [1480, 920, 880, 768, 680])
  await studio(
    (p) => {
      p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-05" });
    },
    async ({ page, row, btn, read, dialog }) => {
      await page.setViewportSize({ width, height: 820 });
      const rest = dialog.getByLabel("休息日");
      const bar = row("a").locator(".studioBar");
      // A resize can move the bar between two geometry reads. Let the
      // browser wait for a stable, hittable bar before the press.
      await bar.hover();
      const r = await bar.boundingBox();
      const date = dialog.locator('[data-studio-day="2027-01-12"]');
      const t = await date.boundingBox();
      const x = t.x + t.width / 2,
        y = r.y + r.height / 2;
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 6 });
      const frame = () =>
        page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      await frame();
      await dialog.locator("[data-gesture-active]").first().waitFor();
      for (
        let i = 0;
        i < 60 && !(await rest.evaluate((e) => e === document.activeElement));
        i++
      )
        await page.keyboard.press("Shift+Tab");
      assert.ok(await rest.evaluate((e) => e === document.activeElement));
      const hit = () =>
        dialog.locator("[data-studio-day]").evaluateAll(
          (els, x) =>
            els.find((e) => {
              const r = e.getBoundingClientRect();
              return r.x <= x && x < r.right;
            })?.dataset.studioDay,
          x,
        );
      const before = await hit();
      await page.keyboard.press("Space");
      await frame();
      const after = await hit();
      const live = await dialog.locator("[data-gesture-active]").count();
      const preview = await bar
        .getAttribute("title", { timeout: 1000 })
        .catch(() => null);
      await page.mouse.move(x + 1, y);
      await frame();
      await page.mouse.up();
      await frame();
      const changed = await btn("预览更改").isEnabled();
      let saved;
      if (changed) {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        saved = (await read()).data.projects[0].rootTasks[0].start;
      }
      console.log({ width, preview, before, after, live, changed, saved });
      if (changed && before !== saved) failures.push(width);
    },
  );
assert.deepEqual(failures, []);
