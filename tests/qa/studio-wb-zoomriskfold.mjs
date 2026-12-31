import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const keyboard = process.env.STUDIO_RISK_KEYS === "1";
if (!keyboard) process.env.WB_MOBILE = "1";
const activate = (button) => (keyboard ? button.press("Enter") : button.tap());
const actual = "2027-02-28";
const target = "last217";
const failures = [];
const small = process.env.STUDIO_RISK_SMALL === "1";
await studio(
  (p) => {
    const [a, b] = p.rootTasks;
    Object.assign(a, {
      owner: "p2",
      start: "2027-01-08",
      actual: "2027-03-01",
    });
    for (let i = 0; i < 260; i++)
      p.rootTasks.push({ ...b, id: "last" + i, name: "节点" + i });
    Object.assign(p.rootTasks[220], { owner: "p0", start: "2027-01-07" });
    Object.assign(p.rootTasks[221], {
      owner: "p0",
      start: "2027-01-11",
      actual,
      predecessors: [{ id: "a", type: "FF", lag: 0 }],
    });
    if (small) p.rootTasks = [a, p.rootTasks[220], p.rootTasks[221]];
    p.studio = {
      order: p.rootTasks.map((t) => t.id),
      batches: [["last216", target]],
      fixed: [],
    };
  },
  async ({ page, dialog, row, btn, read }) => {
    const view = dialog.locator(".studioView");
    const frame = () =>
      page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
    for (const width of keyboard && process.env.WB_MOBILE !== "1"
      ? [1280, 844]
      : [390, 568, 320]) {
      await page.setViewportSize({ width, height: width === 568 ? 320 : 844 });
      await row("last216").scrollIntoViewIfNeeded();
      await activate(btn("折叠A批"));
      await row("a").scrollIntoViewIfNeeded();
      await activate(row("a").locator(".studioName"));
      await dialog.getByLabel("排期月份").fill("2027-01");
      await dialog.getByLabel("休息日").setChecked(false);
      await activate(btn("日"));
      await activate(btn("1 项需核对"));
      if (process.env.STUDIO_RISK_CANCEL) {
        await page.keyboard.press("Escape");
        await frame();
        assert.ok(
          await btn("1 项需核对").evaluate(
            (el) => el === document.activeElement,
          ),
        );
        await activate(btn("1 项需核对"));
      }
      await activate(
        dialog.locator(".studioListBtn").filter({ hasText: "节点217" }),
      );
      await frame();
      const state = await view.evaluate((el, actual) => {
        const active = document.activeElement;
        const r = active.getBoundingClientRect();
        const d = el
          .querySelector('[data-studio-day="' + actual + '"]')
          ?.getBoundingClientRect();
        const x = d && d.x + d.width / 2;
        return {
          control:
            active.ariaLabel ||
            active.className ||
            active.innerText.slice(0, 24),
          id: active.closest("[data-studio-task]")?.dataset.studioTask,
          visible:
            r.top >=
              el.querySelector(".studioHead").getBoundingClientRect().bottom -
                1 &&
            r.bottom <=
              el.querySelector(".studioBalance").getBoundingClientRect().top +
                1,
          date:
            x !== undefined &&
            x >=
              el.querySelector(".studioLabelHead").getBoundingClientRect()
                .right &&
            x < el.getBoundingClientRect().right,
          edges: el.querySelectorAll("[data-studio-edge]").length,
          top: r.top,
          bottom: r.bottom,
          scroll: el.scrollTop,
        };
      }, actual);
      console.log({ width, state });
      if (
        state.id !== target ||
        !state.visible ||
        !state.date ||
        state.edges !== 1
      )
        failures.push(width);
    }
    assert.equal((await read()).revision, 2);
    assert.deepEqual(failures, []);
  },
  "2027-03-02",
);
