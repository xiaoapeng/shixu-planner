import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
await studio(
  (p) => {
    Object.assign(p.rootTasks[0], { owner: "p2", start: "2027-01-15" });
  },
  async ({ row, page, dialog, read }) => {
    const initial = await read();
    const tab = process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab";
    const v = dialog.locator(".studioView");
    for (const width of [390, 568, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await dialog.getByLabel("休息日").setChecked(true);
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      for (const pos of [0, 1, 0.5, 0.55, 0.557, 0.7, 0.8]) {
        await row("a").locator(".studioOwner").focus();
        if (process.env.STUDIO_ROW_WHEEL && width === 390) {
          await row("a").locator(".studioOwner").hover();
          const delta = await v.evaluate(
            (el, p) =>
              Math.round(p * (el.scrollWidth - el.clientWidth)) - el.scrollLeft,
            pos,
          );
          await page.mouse.wheel(delta, 0);
          await page.waitForTimeout(180);
        } else
          await v.evaluate(
            (el, p) =>
              (el.scrollLeft = Math.round(
                p * (el.scrollWidth - el.clientWidth),
              )),
            pos,
          );
        await page.keyboard.press(tab);
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        const state = await v.evaluate((el) => {
          const focus = document.activeElement,
            box = focus.getBoundingClientRect(),
            x = box.left + box.width / 2,
            y = box.top + box.height / 2,
            hit = document.elementFromPoint(x, y);
          return {
            target: focus.className,
            scroll: el.scrollLeft,
            x,
            y,
            left: el.querySelector(".studioLabelHead").getBoundingClientRect()
              .right,
            inside: focus.contains(hit),
            cover: hit?.className,
          };
        });
        console.log(JSON.stringify({ width, pos, state }));
        if (!state.inside || !state.target.includes("studioBar"))
          failures.push({ width, pos, state });
      }
    }
    assert.equal((await read()).revision, initial.revision);
    assert.deepEqual(failures, []);
  },
);
