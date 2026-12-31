import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const mobile = process.env.WB_MOBILE === "1";
const date = process.env.STUDIO_MARK_DAY || "2027-01-29";
const results = [];
await studio(
  (p) => {
    p.from = "2027-01-01";
    p.to = "2027-01-31";
    p.marks = [{ id: "m", name: "上线", date, color: 2 }];
  },
  async ({ page, dialog, read }) => {
    if (process.env.STUDIO_MARK_WIDTH)
      await page.setViewportSize({
        width: Number(process.env.STUDIO_MARK_WIDTH),
        height: 844,
      });
    for (const rest of [false, true]) {
      await dialog.getByLabel("休息日").setChecked(rest);
      const view = dialog.locator(".studioView");
      await view.evaluate((el) => (el.scrollLeft = el.scrollWidth));
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      const label = dialog.locator(".studioMarks button");
      const state = await label.evaluate((el, date) => {
        const r = el.getBoundingClientRect();
        const cell = document.querySelector('[data-studio-day="' + date + '"]');
        // A hidden January weekend ends at the right edge of Friday.
        const day = (
          cell ?? document.querySelector('[data-studio-day="2027-01-29"]')
        ).getBoundingClientRect();
        const line = document
          .querySelector(".studioShade.milestone")
          .getBoundingClientRect();
        const below = document
          .elementFromPoint(r.x + r.width / 2, day.bottom - 12)
          ?.closest("[data-studio-day]")?.dataset.studioDay;
        return {
          below,
          hidden: !cell,
          text: el.innerText,
          label: [r.left, r.right],
          day: [day.left, day.right],
          line: line.x,
          edge: line.right,
          overlap: r.right > day.left && r.left < day.right,
        };
      }, date);
      console.log({ mobile, rest, ...state });
      const hiddenWeekend =
        !rest && ["2027-01-30", "2027-01-31"].includes(date);
      assert.equal(state.hidden, hiddenWeekend);
      if (hiddenWeekend) assert.ok(Math.abs(state.edge - state.day[1]) < 1);
      else assert.ok(Math.abs(state.line - state.day[0]) < 1);
      if (mobile) await label.tap();
      else await label.click();
      const tip = dialog.locator(".studioScaleDetail");
      assert.ok((await tip.innerText()).includes(date));
      await page.keyboard.press("Escape");
      await tip.waitFor({ state: "hidden" });
      results.push(
        state.overlap ||
          state.text.includes(
            Number(date.slice(5, 7)) + "/" + Number(date.slice(-2)),
          ),
      );
    }
    assert.equal((await read()).revision, 2);
    assert.deepEqual(results, [true, true]);
  },
);
