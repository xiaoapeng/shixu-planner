import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
const week = !!process.env.STUDIO_CLOSED_WEEK;
if (week) process.env.WB_MOBILE = "1";
await studio(
  (p, data) => {
    p.from = "2027-01-01";
    p.to = week ? "2027-01-07" : "2027-01-31";
    for (let i = 1; i <= (week ? 7 : 31); i++)
      data.calendar["2027-01-" + String(i).padStart(2, "0")] = false;
    p.marks = [{ id: "m1", name: "交接", date: p.from, color: 1 }];
    p.rootTasks[0].owner = "p2";
  },
  async ({ dialog, row, btn, read }) => {
    await row("a").locator(".studioName").click();
    await dialog.getByLabel("批次起点").fill("");
    for (const type of ["zoom", "balance"]) {
      await btn("全局").click();
      const el = dialog.locator("[data-studio-" + type + "]").first();
      const day = await el.getAttribute("data-studio-" + type);
      assert.equal(day, "2027-01-01");
      if (week) await el.tap();
      else await el.press("Enter");
      const state = await dialog.evaluate((root) => {
        const axis = root.querySelector("[data-axis-ruler]");
        return {
          ...axis.dataset,
          days: [...root.querySelectorAll("[data-studio-day]")].map(
            (d) => d.dataset.studioDay,
          ),
          focus: document.activeElement.dataset.studioDay,
          marks: root.querySelector(".studioMarks").innerText,
        };
      });
      console.log(JSON.stringify({ type, day, state }));
      if (!state.days.includes(day) || (!week && state.focus !== day))
        failures.push(type);
      assert.equal(await dialog.getByLabel("批次起点").inputValue(), "");
    }
    assert.equal((await read()).revision, 2);
    assert.deepEqual(failures, []);
  },
);
