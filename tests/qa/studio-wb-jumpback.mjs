import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const manual of [false, true])
  for (const rename of [false, true])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[2].predecessors = [{ id: "ext", lag: 0 }];
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            { ...p.rootTasks[3], id: "ext", owner: "p2", start: "2027-01-29" },
          ],
        });
      },
      async ({ row, btn, dialog, read, save, rebase }) => {
        const focus = (id) => row(id).locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        await row("a").locator(".studioPick").click();
        await row("c")
          .locator(".studioPick")
          .click({ modifiers: ["Meta"] });
        const person = btn("分给周宁");
        await person.getByText(/预计 2\/1 完成/).waitFor();
        await person.click();
        if (manual) {
          await focus("a");
          await field.fill("2027-01-13");
        }
        await focus("c");
        await btn("确认落位").click();
        await focus("a");
        const initial = await field.inputValue();
        const month = await dialog.getByLabel("排期月份").inputValue();
        await row("d").locator(".studioRank").press("ArrowUp");
        if (rename) {
          const data = (await read()).data;
          data.projects[1].name += "改名";
          await save(data);
          await rebase();
        }
        await focus("a");
        const beforeUndo = await field.inputValue();
        await btn("撤销").click();
        await focus("a");
        const selected = await field.inputValue();
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const [a, , c] = (await read()).data.projects[0].rootTasks;
        console.log({
          manual,
          rename,
          month,
          initial,
          beforeUndo,
          selected,
          saved: [a.start, c.start],
        });
        const expected = manual ? "2027-01-13" : "2027-01-04";
        if (
          initial !== expected ||
          selected !== expected ||
          a.start !== expected ||
          c.start !== "2027-02-01"
        )
          failed.push({ manual, rename });
      },
    );
assert.deepEqual(failed, []);
