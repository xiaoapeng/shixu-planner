import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks.push(
      ...Array.from({ length: 260 }, (_, i) => ({
        ...p.rootTasks[0],
        id: "n" + i,
        name: "追加" + i,
      })),
    );
    p.rootTasks[0].owner = "p2";
    p.rootTasks[0].start = "2027-01-04";
  },
  async ({ row, page }) => {
    await page.setViewportSize({ width: 740, height: 480 });
    await row("a").locator(".studioRank").focus();
    const missing = [],
      steps = [];
    for (let n = 0; n < 190; n++) {
      await page.keyboard.press(
        (n >= 100 ? "Shift+" : "") +
          (process.env.WB_ENGINE === "webkit" ? "Alt+Tab" : "Tab"),
      );
      const check = await page.evaluate(() => {
        const e = document.activeElement,
          r = e.getBoundingClientRect(),
          v = e.closest(".studioView"),
          row = e.closest("[data-studio-task]");
        if (!row || !v) return { elsewhere: e.outerHTML.slice(0, 88) };
        const x = r.left + r.width / 2,
          y = r.top + r.height / 2,
          hit = document.elementFromPoint(x, y);
        return {
          id: row.dataset.studioTask,
          class: e.className,
          inside: e.contains(hit),
          top: r.top,
          bottom: r.bottom,
          cover: hit?.className,
        };
      });
      if (!check.inside) missing.push({ n, ...check });
      steps.push(check.id);
    }
    console.log(
      "遮挡",
      missing.length,
      missing.slice(0, 3),
      "访问行",
      new Set(steps).size,
    );
    assert.equal(missing.length, 0, "Tab和Shift+Tab的当前焦点不能被吸附行遮挡");
  },
);
