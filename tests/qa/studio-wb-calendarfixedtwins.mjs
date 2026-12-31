import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
await studio(
  (p, data) => {
    p.rootTasks = p.rootTasks.slice(0, 1);
    for (const [i, id] of ["q", "r"].entries()) {
      const day = "2027-01-0" + (5 + i),
        task = {
          id: "t" + id,
          name: "值班",
          owner: "p1",
          start: day,
          rate: 0.35,
          days: 0.35,
        };
      data.projects.push({
        ...p,
        name: "支持",
        id,
        rootTasks: [task],
        studio: {
          order: [task.id],
          batches: [],
          fixed: [{ id: task.id, from: day, to: day, rate: 0.35 }],
        },
      });
    }
  },
  async ({ btn, page, dialog, read }) => {
    const initial = await read();
    await btn("退出沉浸排期").click();
    await dialog.waitFor({ state: "hidden" });
    await btn("工作日历", page).click();
    const warnings = [];
    for (const day of ["2027-01-05", "2027-01-06"]) {
      const cell = page.locator('.month button[title^="' + day + '"]');
      await cell.click();
      await btn("应用更改", page).click();
      const error = page.getByText(/固定投入区间内没有工作日/).first();
      await error.waitFor();
      warnings.push(await error.innerText());
      console.log(day, warnings.at(-1));
      assert.deepEqual(await read(), initial);
      await cell.click();
    }
    assert.notEqual(warnings[0], warnings[1]);
  },
  "2027-01-01",
);
