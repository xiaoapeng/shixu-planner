import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { zoomProject } from "./studio-zoom-fixture.mjs";
const failed = [];
const sizes = [
  [320, 568],
  [390, 844],
  [430, 932],
  [540, 720],
  [568, 320],
  [667, 375],
  [844, 390],
  [932, 430],
  [960, 480],
  [1024, 768],
  [1440, 900],
];
await studio(
  (p, data) => {
    zoomProject(p, data);
    p.marks = Array.from({ length: 25 }, (_, i) => ({
      id: "m" + i,
      date: "2027-02-02",
      color: i % 3,
      name: "节点" + (i + 1) + "交付前置依赖和系统验收",
    }));
  },
  async ({ page, dialog, btn, read }) => {
    const initial = await read();
    await btn("全局").click();
    const wait = () =>
      page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await wait();
      const label = dialog.locator(".studioMarks .studioScaleLabel").first();
      const title = await label.getAttribute("aria-label");
      assert.ok(title.includes("节点25"));
      await label.click();
      await wait();
      const tip = dialog.locator(".studioScaleDetail");
      await tip.waitFor();
      const state = await dialog.evaluate((root) => {
        const e = root.querySelector(".studioScaleDetail"),
          r = e.getBoundingClientRect();
        const area = root.querySelector(".studioView"),
          head = area.querySelector(".studioHead").getBoundingClientRect(),
          foot = area.querySelector(".studioBalance").getBoundingClientRect();
        const clipped = [
          ...root.querySelectorAll(
            ".studioNavigation button,.studioNavigation input",
          ),
        ]
          .filter((b) => {
            const s = b.getBoundingClientRect();
            return (
              s.x < -0.51 ||
              s.right > innerWidth + 0.51 ||
              !b.contains(
                document.elementFromPoint(
                  s.x + s.width / 2,
                  s.y + s.height / 2,
                ),
              )
            );
          })
          .map((b) => b.ariaLabel || b.textContent);
        return {
          bottom: r.bottom,
          top: r.top,
          left: r.left,
          right: r.right,
          clipped,
          visible: foot.top - head.bottom,
          scroll: e.scrollHeight > e.clientHeight,
        };
      });
      await label.press("ArrowDown");
      const moved = await tip.evaluate((e) => e.scrollTop);
      await label.press("Escape");
      await tip.waitFor({ state: "hidden" });
      await dialog.waitFor();
      await wait();
      console.log({ width, height, ...state, moved });
      if (
        state.bottom > height + 1 ||
        state.right > width + 1 ||
        state.left < 0 ||
        state.top < 0 ||
        state.clipped.length ||
        (state.scroll && !moved) ||
        state.visible < 1
      )
        failed.push([width, height, state]);
    }
    assert.ok(await btn("预览更改").isDisabled());
    assert.equal((await read()).revision, initial.revision);
  },
);
assert.deepEqual(failed, []);
