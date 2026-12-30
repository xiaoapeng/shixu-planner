import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
for (const touch of [false, true]) {
  if (touch && process.env.WB_ENGINE && process.env.WB_ENGINE !== "chromium")
    continue;
  process.env.WB_MOBILE = touch ? "1" : "0";
  await studio(
    () => {},
    async ({ page, dialog, row, btn, read }) => {
      const scrolled = !!process.env.STUDIO_PAN_SCROLL;
      if (scrolled) await page.setViewportSize({ width: 510, height: 844 });
      const initial = await read();
      await row("c").locator(".studioRank").press("ArrowDown");
      const axis = dialog.locator("[data-axis-ruler]");
      const frame = async () => {
        await page.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
        return axis.evaluate((e) => [
          e.dataset.first,
          e.dataset.last,
          e.closest(".studioView").scrollLeft,
        ]);
      };
      const cdp = touch ? await page.context().newCDPSession(page) : null;
      for (const scale of ["默认", "周"]) {
        if (scale === "周") await btn("周").click();
        if (scrolled && scale === "默认")
          await dialog
            .locator(".studioView")
            .evaluate((el) => (el.scrollLeft = 181));
        const original = await frame(),
          rect = await axis.boundingBox();
        const x = Math.floor(
            rect.x +
              original[2] +
              (Math.min(
                rect.width,
                page.viewportSize().width - rect.x - original[2],
              ) -
                10) *
                0.75,
          ),
          y = Math.floor(rect.y + rect.height - 12);
        const dispatch = (phase, x) =>
          cdp.send("Input.dispatchTouchEvent", {
            type: "touch" + phase,
            touchPoints: phase === "End" ? [] : [{ x, y, id: 1 }],
          });
        if (touch) {
          await dispatch("Start", x);
          await dispatch("Move", x - 24);
          await dispatch("Move", x - 75);
        } else {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x - 120, y, { steps: 5 });
        }
        const moved = await frame();
        if (touch) {
          await dispatch("Move", x);
          await frame();
          await dispatch("End");
        } else {
          await page.mouse.move(x, y, { steps: 4 });
          await page.mouse.up();
        }
        const final = await frame();
        console.log({ touch, scale, original, moved, final });
        assert.notDeepEqual(moved, original);
        if (final.join() !== original.join())
          failures.push([touch, scale, final]);
      }
      await btn("撤销").click();
      assert.ok(await btn("预览更改").isDisabled());
      assert.equal((await read()).revision, initial.revision);
      await cdp?.detach();
    },
  );
}
assert.deepEqual(failures, []);
