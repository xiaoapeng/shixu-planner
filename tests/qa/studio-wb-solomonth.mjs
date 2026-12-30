import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];

for (const multi of [false, true])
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
      async ({ row, btn, dialog, read, save, rebase, page, openStudio }) => {
        const focus = (id) => row(id).locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        await row("a").locator(".studioPick").click();
        if (multi)
          await row("c")
            .locator(".studioPick")
            .click({ modifiers: ["Meta"] });
        const person = btn("分给周宁");
        await person.getByText(/预计/).waitFor();
        const label = await person.innerText();
        await person.click();
        await focus("a");
        const original = await field.inputValue();
        if (!multi) {
          await row("c").locator(".studioPick").click();
          await person.getByText(/预计/).waitFor();
          await person.click();
        }
        await focus("c");
        await btn("确认落位").click();
        await focus("a");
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
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const [a, , c] = (await read()).data.projects[0].rootTasks;
        console.log({
          multi,
          label,
          original,
          rename,
          month,
          initial,
          selected,
          saved: [a.start, c.start],
        });
        const expected = "2027-01-04";
        if (
          original !== expected ||
          initial !== expected ||
          selected !== expected ||
          a.start !== expected ||
          c.start !== "2027-02-01"
        )
          failed.push({ multi, rename });
      },
    );
assert.deepEqual(failed, []);
