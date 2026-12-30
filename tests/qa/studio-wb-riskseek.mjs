import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    const [a, b] = p.rootTasks;
    a.start = "2027-01-29";
    b.start = "2027-01-28";
    b.predecessors = [{ id: "a", lag: 0 }];
  },
  async ({ row, dialog, btn, page }) => {
    await page.setViewportSize({ width: 740, height: 640 });
    await btn("1 项需核对").click();
    await dialog
      .locator(".studioPanelBody .studioListBtn")
      .filter({ hasText: "任务b" })
      .click();
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    const result = await row("b")
      .locator(".studioBar")
      .evaluate((el) => {
        const view = el.closest(".studioView"),
          r = el.getBoundingClientRect();
        return {
          start: r.left,
          end: r.right,
          left: view.querySelector(".studioLabelHead").getBoundingClientRect()
            .right,
          right: view.getBoundingClientRect().right,
        };
      });
    console.log(result, await dialog.locator(".studioSummary").innerText());
    assert.ok(
      result.start < result.right && result.end > result.left,
      "定位日期风险后应可见所选任务条",
    );
  },
);
