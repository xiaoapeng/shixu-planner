import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
await studio(
  (p) => {
    p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
    p.rootTasks[0].start = "2027-01-25";
    p.rootTasks[1].start = "2027-02-01";
    p.studio = {
      order: ["a", "b", "c", "d"],
      batches: [["a", "b"]],
      fixed: [],
    };
  },
  async ({ row, dialog, page, btn }) => {
    const month = dialog.getByLabel("排期月份");
    await row("b").locator(".studioOutside").click();
    assert.equal(await month.inputValue(), "2027-02");
    const bar = row("b").locator(".studioBar");
    await bar.focus();
    await page.keyboard.press("ArrowRight");
    const shown = await month.inputValue();
    console.log(
      shown,
      await row("b").innerText(),
      await page.evaluate(() => document.activeElement.className),
    );
    await btn("管理批次").click();
    const active = await dialog
      .locator(".manage .panelTitle strong")
      .innerText();
    console.log(active);
    assert.equal(shown, "2027-02");
    assert.equal(active, "任务b");
  },
);
