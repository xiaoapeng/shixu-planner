import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const input of [null, "", "2027-01-14"])
  for (const repeats of [0, 1, 2])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[2].predecessors = [{ id: "ext", lag: 0 }];
        p.studio = { order: [..."abcd"], batches: [], fixed: [] };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            { ...p.rootTasks[3], id: "ext", owner: "p2", start: "2027-01-29" },
          ],
        });
      },
      async ({ row, btn, dialog, read, save, rebase }) => {
        const focus = (id) => row(id).locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        for (const key of ["ArrowDown", "ArrowUp"])
          await row("a").locator(".studioRank").press(key);
        await row("a").locator(".studioPick").click();
        await row("c")
          .locator(".studioPick")
          .click({ modifiers: ["Meta"] });
        const person = btn("分给周宁");
        await person.getByText(/预计/).waitFor();
        await person.click();
        await focus("c");
        await btn("确认落位").click();
        await focus("a");
        if (input !== null) await field.fill(input);
        await btn("管理批次").click();
        await btn("清除整批日期与人选，保留依赖").click();
        for (let i = 0; i < repeats; i++) {
          const data = (await read()).data;
          data.projects[1].name += "改名";
          await save(data);
          await rebase();
          await btn("撤销").waitFor({ state: "visible" });
        }
        await btn("撤销").click();
        await focus("a");
        const selected = await field.inputValue();
        if (selected) await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const [a, , c] = (await read()).data.projects[0].rootTasks;
        console.log({ repeats, input, selected, saved: a.start });
        const expected = input ?? "2027-01-04";
        if (
          selected !== expected ||
          a.start !== expected ||
          c.start !== "2027-02-01"
        )
          failed.push({ input, repeats });
      },
    );
assert.deepEqual(failed, []);
