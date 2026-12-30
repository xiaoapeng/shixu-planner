import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const failed = [];
for (const gap of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks.forEach((t) => (t.days = 0.2));
      data.projects.push({
        ...p,
        id: "q",
        name: "跨项目",
        rootTasks: [
          {
            ...p.rootTasks[3],
            id: "ext",
            owner: "p2",
            start: p.from,
            days: 0.6,
            rate: 0.6,
          },
        ],
      });
    },
    async ({ btn, row, dialog, read }) => {
      const second = gap ? "c" : "b";
      await row("a").locator(".studioPick").click();
      await row(second)
        .locator(".studioPick")
        .click({ modifiers: gap ? ["Meta"] : ["Shift"] });
      const owner = btn("分给周宁");
      await owner.getByText(/预计/).waitFor();
      const estimate = await owner.innerText();
      console.log(
        (await dialog.locator(".studioAssign").innerText()).slice(0, 62),
      );
      await owner.click();
      const chosen = [];
      for (const id of gap ? ["a", "c"] : ["a"]) {
        await row(id).locator(".studioName").click();
        chosen.push(await dialog.getByLabel("批次起点").inputValue());
        await btn("确认落位").click();
      }
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const tasks = latest.data.projects[0].rootTasks;
      const ends = tasks
        .filter((t) => t.owner === "p2")
        .map((t) => schedule(t, latest.data.calendar).end);
      console.log({ gap, estimate, chosen, ends });
      assert.equal(ends.length, 2);
      if (
        !estimate.includes(
          "1/" + Number(ends.sort().at(-1).slice(-2)) + " 完成",
        )
      )
        failed.push(gap);
    },
  );
assert.deepEqual(failed, []);
