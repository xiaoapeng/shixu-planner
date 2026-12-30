import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const fails = [];
for (const fixedFirst of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[fixedFirst ? 0 : 1].start = "2027-01-25";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[2],
            id: "ext",
            owner: "p2",
            start: p.from,
            days: 0.6,
            rate: 0.6,
          },
        ],
      });
    },
    async ({ row, read, dialog, btn, openStudio, page }) => {
      await row("a").locator(".studioPick").click();
      await row("b")
        .locator(".studioPick")
        .click({ modifiers: ["Shift"] });
      const owner = btn("分给周宁");
      await owner.getByText(/预计.*完成/).waitFor();
      const estimate = await owner.innerText();
      await owner.click();
      await row(fixedFirst ? "b" : "a")
        .locator(".studioName")
        .click();
      const chosen = await dialog.getByLabel("批次起点").inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const latest = await read(),
        tasks = latest.data.projects[0].rootTasks;
      assert.equal(tasks[fixedFirst ? 0 : 1].start, "2027-01-25");
      const end = schedule(tasks[fixedFirst ? 1 : 0], latest.data.calendar).end;
      console.log({ fixedFirst, estimate, chosen, end });
      if (!estimate.includes("1/" + Number(end.slice(-2)) + " 完成"))
        fails.push({ fixedFirst, chosen, end });
    },
  );
assert.deepEqual(fails, []);
