import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { zoomProject } from "./studio-zoom-fixture.mjs";
const failures = [];
await studio(zoomProject, async ({ page, dialog, btn, read }) => {
  const start = await read();
  const tab = process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab";
  for (const [width, height] of [
    [390, 844],
    [568, 320],
    [768, 540],
    [1280, 800],
  ]) {
    await page.setViewportSize({ width, height });
    await dialog.getByLabel("休息日").setChecked(true);
    await btn("下月").click();
    await dialog.getByLabel("排期月份").fill("2027-01");
    await dialog.locator("[data-studio-day]").first().focus();
    let missed = 0;
    for (let i = 0; i <= 60; i++) {
      if (i) await page.keyboard.press(i > 30 ? "Shift+" + tab : tab);
      const inspect = () =>
        dialog.evaluate((root) => {
          const a = document.activeElement,
            box = a.getBoundingClientRect(),
            v = root.querySelector(".studioView"),
            left = v
              .querySelector(".studioLabelHead")
              .getBoundingClientRect().right;
          const hit = document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2,
          );
          return {
            day: a.dataset.studioDay,
            left,
            scroll: v.scrollLeft,
            x: box.left,
            w: box.width,
            y: box.top,
            visible: a.contains(hit),
            cover: hit?.className,
          };
        });
      let state = await inspect();
      if (!state.visible) {
        await page.waitForTimeout(420);
        state = await inspect();
        if (!state.visible) console.log(JSON.stringify({ width, i, state }));
      }
      const expected =
        "2027-01-" + String(1 + Math.min(i, 60 - i)).padStart(2, "0");
      if (state.day !== expected || !state.visible) {
        if (!missed) failures.push({ width, height, i, expected, state });
        missed++;
      }
    }
    console.log({ width, height, missed });
  }
  assert.equal((await read()).revision, start.revision);
  assert.deepEqual(failures, []);
});
