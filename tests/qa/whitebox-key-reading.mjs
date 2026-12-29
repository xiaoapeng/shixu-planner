import { withGroup } from "./whitebox-group.mjs";
import { sample } from "../../src/domain/sample.ts";
import assert from "node:assert/strict";
const count = Number(process.env.WB_ROWS || 30);
for (const key of ["Tab", "Shift+Tab"]) {
  await withGroup(async ({ seed, page, url, group }) => {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    p.features = [];
    p.rootTasks = Array.from({ length: count }, (_, i) => ({
      id: "leaf" + i,
      name: "任务" + i,
      owner: "",
      start: "2027-01-04",
      days: 1,
      rate: 1,
    }));
    await seed(data);
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.goto(url + "/?" + new URLSearchParams({ group, project: p.id }));
    await page.mouse.move(1, 1);
    await page
      .locator(
        '[data-rel-row="leaf' +
          (key === "Tab" ? 0 : count - 1) +
          '"] .childName',
      )
      .focus();
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r())),
        ),
    );
    let scrolled = false;
    // Firefox may scroll while focus is on an intervening button.
    const offset = await page
      .locator(".sheet .scroll")
      .evaluate((e) => e.scrollTop);
    const shortcut =
      process.env.WB_ENGINE === "webkit" && process.platform === "darwin"
        ? "Alt+" + key
        : key;
    for (let i = 0; i < 85; i++) {
      await page.keyboard.press(shortcut);
      const state = await page.evaluate(async () => {
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r())),
        );
        const el = document.activeElement;
        if (!el.matches(".childName:focus-visible")) return;
        const row = el.closest("[data-rel-row]");
        return {
          id: row.dataset.relRow,
          reading: row.dataset.reading,
          scroll: el.closest(".scroll").scrollTop,
          bands: document.querySelectorAll(".datesRow .readingBand").length,
        };
      });
      if (!state) continue;
      console.log(key, state);
      if (offset === state.scroll) continue;
      scrolled = true;
      assert.equal(state.reading, "true", "Tab 自动滚屏后键盘焦点仍应高亮");
      assert.ok(state.bands > 0);
      await page.keyboard.press("Escape");
      await page
        .locator(".datesRow .readingBand")
        .first()
        .waitFor({ state: "hidden" });
      assert.equal(await page.locator("[data-reading]").count(), 0);
      break;
    }
    assert.ok(scrolled);
  });
}
