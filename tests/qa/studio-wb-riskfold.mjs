import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    const [a, b, c, d] = p.rootTasks;
    a.start = "2027-02-26";
    b.start = "2027-01-04";
    c.start = "2027-02-25";
    b.owner = c.owner = "p2";
    c.predecessors = [{ id: "a", lag: 0 }];
    p.rootTasks = [
      a,
      ...Array.from({ length: 240 }, (_, i) => ({
        ...d,
        id: "f" + i,
        name: "填充" + i,
      })),
      b,
      c,
      d,
    ];
    p.studio = {
      order: p.rootTasks.map((t) => t.id),
      fixed: [],
      batches: [["b", "c"]],
    };
  },
  async ({ btn, row, dialog, page }) => {
    await page.setViewportSize({ width: 740, height: 640 });
    await row("b").scrollIntoViewIfNeeded();
    await btn("折叠A批").click();
    await row("a").scrollIntoViewIfNeeded();
    await btn("1 项需核对").click();
    await dialog
      .locator(".studioPanelBody .studioListBtn")
      .filter({ hasText: "任务c" })
      .click();
    await row("c").locator(".studioBar").waitFor();
    const box = await row("c")
      .locator(".studioBar")
      .evaluate((el) => {
        const v = el.closest(".studioView"),
          r = el.getBoundingClientRect();
        return {
          x: r.x,
          y: r.y,
          left: v.querySelector(".studioLabelHead").getBoundingClientRect()
            .right,
          right: v.getBoundingClientRect().right,
          top: v.querySelector(".studioHead").getBoundingClientRect().bottom,
          bottom: v.querySelector(".studioBalance").getBoundingClientRect().top,
          focus:
            document.activeElement.closest("[data-studio-task]")?.dataset
              .studioTask,
        };
      });
    console.log(box);
    assert.equal(await dialog.getByLabel("排期月份").inputValue(), "2027-02");
    assert.ok(
      box.x >= box.left &&
        box.x < box.right &&
        box.y >= box.top &&
        box.y < box.bottom,
    );
    assert.equal(box.focus, "c");
  },
);
