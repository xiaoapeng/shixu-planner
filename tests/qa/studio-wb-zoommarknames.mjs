import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p) => {
    p.name = "项目";
    p.rootTasks = p.rootTasks.slice(0, 2);
    p.marks = p.rootTasks.map(({ id }, color) => ({
      name:
        color && process.env.STUDIO_MARK_HIDDEN === "1" ? "上\u200b线" : "上线",
      id: "m" + id,
      color,
      date: process.env.STUDIO_MARK_REST === "1" ? "2027-01-31" : "2027-01-05",
    }));
    for (const t of p.rootTasks)
      Object.assign(t, {
        owner: "p1",
        start:
          process.env.STUDIO_MARK_REST === "1" ? "2027-01-29" : "2027-01-04",
        rate: 0.5,
        milestoneId: "m" + t.id,
      });
  },
  async ({ dialog, btn, read, page }) => {
    const initial = await read();
    const click = (b) =>
      process.env.WB_MOBILE === "1" ? b.tap() : b.press("Enter");
    const labels = dialog.locator(".studioMarks .studioScaleLabel");
    const results = [];
    for (const scale of ["全局", "日"]) {
      await click(btn(scale));
      await click(labels.first());
      const detail = dialog.locator(".studioScaleDetail");
      results.push([
        scale,
        await labels.first().getAttribute("aria-label"),
        await detail.innerText(),
      ]);
      await page.keyboard.press("Escape");
    }
    console.log(results);
    assert.deepEqual(await read(), initial);
    for (const [, aria, detail] of results)
      for (const text of [aria, detail]) {
        assert.ok(
          text.includes("ma") && text.includes("mb"),
          "同日同名里程碑应能区分两个编号",
        );
      }
  },
);
