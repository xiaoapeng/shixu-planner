import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
process.env.WB_MOBILE = "1";
const failures = [];
for (const day of ["2027-01-13", "2099-12-31"]) {
  await studio(
    (p) => {
      p.from = day.slice(0, 7) + "-01";
      p.to = day.slice(0, 7) + "-31";
      Object.assign(p.rootTasks[0], { owner: "p2", start: day });
    },
    async ({ page, dialog, btn, row, read }) => {
      const before = await read();
      for (const width of [390, 350, 320]) {
        await page.setViewportSize({ width, height: 740 });
        await dialog.getByLabel("休息日").setChecked(true);
        await btn("全局").tap();
        const bar = row("a").locator(".studioBar");
        await bar.tap();
        await page.waitForFunction(() =>
          document.querySelector("[data-studio-day]"),
        );
        const state = await dialog.evaluate((root, d) => {
          const view = root.querySelector(".studioView"),
            label = root
              .querySelector(".studioLabelHead")
              .getBoundingClientRect(),
            target = root
              .querySelector('[data-studio-day="' + d + '"]')
              ?.getBoundingClientRect();
          return {
            left: label.right,
            right: view.getBoundingClientRect().right,
            scroll: view.scrollLeft,
            start: target?.x,
            end: target?.right,
            centre: target?.x + target?.width / 2,
          };
        }, day);
        console.log({ day, width, ...state });
        if (!(state.centre >= state.left && state.centre < state.right))
          failures.push({ day, width });
      }
      assert.equal((await read()).revision, before.revision);
    },
    day.slice(0, 7) + "-11",
  );
}
assert.deepEqual(failures, []);
