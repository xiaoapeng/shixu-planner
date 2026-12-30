import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const split of ["all", "one", "none"])
  for (const rename of [false, true])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[3].predecessors = [{ id: "ext", lag: 0 }];
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            { ...p.rootTasks[2], id: "ext", owner: "p2", start: "2027-01-29" },
          ],
        });
      },
      async ({ row, btn, dialog, read, save, rebase }) => {
        const focus = (id) => row(id).locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        await row("a").locator(".studioPick").click();
        await row("b")
          .locator(".studioPick")
          .click({ modifiers: ["Shift"] });
        await row("d")
          .locator(".studioPick")
          .click({ modifiers: ["Meta"] });
        const person = btn("分给周宁");
        await person.getByText(/预计 2\/1 完成/).waitFor();
        await person.click();
        await focus("d");
        await btn("确认落位").click();
        await focus("a");
        if (split !== "none") {
          await btn("管理批次").click();
          await btn(
            split === "all" ? "全部拆为单项" : "将本项独立成批",
          ).click();
          await focus("a");
        }
        const initial = await field.inputValue();
        const month = await dialog.getByLabel("排期月份").inputValue();
        if (rename) {
          const data = (await read()).data;
          data.projects[1].name += "改名";
          await save(data);
          await rebase();
        }
        await focus("a");
        const selected = await field.inputValue();
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const [a, , , c] = (await read()).data.projects[0].rootTasks;
        console.log({
          split,
          rename,
          month,
          initial,
          selected,
          saved: [a.start, c.start],
        });
        const expected = "2027-01-04";
        if (
          initial !== expected ||
          selected !== expected ||
          a.start !== expected ||
          c.start !== "2027-02-01"
        )
          failed.push({ split, rename });
      },
    );
assert.deepEqual(failed, []);
