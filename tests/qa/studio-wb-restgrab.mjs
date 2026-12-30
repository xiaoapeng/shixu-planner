import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const cases = [];
for (const [date, special, folded, offset = 0, wanted = "2027-01-08"] of [
  ["2027-01-08", false, false],
  ["2027-01-09", false, false],
  ["2027-01-10", false, false],
  ["2027-01-11", false, false],
  ["2027-01-09", true, false],
  ["2027-01-11", true, false],
  ["2027-01-11", true, true],
  ["2027-01-09", false, true],
  ["2027-01-09", false, false, -1, "2027-01-07"],
  ["2027-01-09", false, false, 2],
  ["2027-01-09", false, false, 3, "2027-01-11"],
  ["2027-01-11", true, true, -2, "2027-01-07"],
  ["2027-01-11", true, true, 1],
  ["2027-01-11", true, true, 2, "2027-01-09"],
])
  await studio(
    (p, data) => {
      if (special) data.calendar = { "2027-01-09": true, "2027-01-11": false };
      Object.assign(p.rootTasks[0], {
        owner: "p2",
        days: 3,
        start: "2027-01-08",
      });
      p.studio = { order: ["a", "b", "c", "d"], batches: [["a"]], fixed: [] };
      if (folded) {
        Object.assign(p.rootTasks[1], { owner: "p2", start: "2027-01-13" });
        p.studio.batches = [["a", "b"]];
      }
    },
    async ({ page, dialog, row, btn, read }) => {
      if (folded) await btn("折叠A批").click();
      await dialog.getByLabel("休息日").check();
      const bar = row("a").locator(".studioBar");
      const day = dialog.locator('[data-studio-day="' + date + '"]');
      await day.evaluate((el) => {
        const v = el.closest(".studioView"),
          r = v.getBoundingClientRect();
        v.scrollLeft += el.getBoundingClientRect().left - (r.right - 160);
      });
      const b = await bar.boundingBox(),
        d = await day.boundingBox(),
        x = d.x + d.width / 2,
        y = b.y + b.height / 2;
      assert.ok(
        await bar.evaluate(
          (el, { x, y }) => el.contains(document.elementFromPoint(x, y)),
          { x, y },
        ),
      );
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + offset * d.width, y + 8, { steps: 4 });
      await page.mouse.up();
      const changed = await btn("预览更改").isEnabled();
      if (changed) {
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
      }
      const latest = await read();
      const start = latest.data.projects[0].rootTasks[0].start;
      console.log(date, special, folded, offset, changed, start, wanted);
      cases.push({ start, wanted });
    },
  );
for (const { start, wanted } of cases) assert.equal(start, wanted);
