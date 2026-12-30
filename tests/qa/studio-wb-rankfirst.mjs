import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const manual of [false, true])
  for (const rename of [false, true])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[3],
              id: "ext",
              owner: "p2",
              start: "2027-01-04",
              days: 0.6,
              rate: 0.6,
            },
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
        await person.getByText(/预计 1\/6 完成/).waitFor();
        await person.click();
        if (manual) {
          await focus("c");
          await field.fill("2027-01-13");
        }
        await focus("a");
        for (let i = 0; i < 2; i++)
          await row("c").locator(".studioRank").press("ArrowUp");
        await focus("c");
        const initial = await field.inputValue();
        if (rename) {
          const data = (await read()).data;
          data.projects[1].name += "改名";
          await save(data);
          await rebase();
        }
        await focus("c");
        const selected = await field.inputValue();
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const [a, , c] = (await read()).data.projects[0].rootTasks;
        console.log({
          manual,
          rename,
          initial,
          selected,
          saved: [a.start, c.start],
        });
        const expected = manual ? "2027-01-13" : "2027-01-04";
        assert.equal(a.owner, "p2");
        if (
          initial !== expected ||
          selected !== expected ||
          c.start !== expected
        )
          failed.push({ manual, rename });
      },
    );
assert.deepEqual(failed, []);
