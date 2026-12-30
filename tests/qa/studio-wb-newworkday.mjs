import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
const friday = "2027-01-01",
  monday = "2027-01-04";
for (const extra of [false, true])
  for (const manual of [false, true])
    await studio(
      (p, data) => {
        p.from = friday;
        data.calendar = { [friday]: false };
        p.rootTasks[0].days = 0.6;
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[3],
              id: "ext",
              owner: "p2",
              start: friday,
              days: 0.4,
              rate: 0.4,
            },
          ],
        });
      },
      async ({ row, btn, dialog, read, save, rebase, page, openStudio }) => {
        const focus = () => row("a").locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        await row("a").locator(".studioPick").click();
        if (extra)
          await row("c")
            .locator(".studioPick")
            .click({ modifiers: ["Meta"] });
        const person = btn("分给周宁");
        await person.getByText(/预计/).waitFor();
        await person.click();
        await focus();
        const initial = await field.inputValue();
        if (manual) {
          await field.fill("2027-01-06");
          await field.fill(monday);
        }
        const data = (await read()).data;
        data.calendar = {};
        await save(data);
        await rebase();
        await focus();
        const selected = await field.inputValue();
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        await page.reload();
        await openStudio();
        await row("a").waitFor();
        const after = (await read()).data;
        assert.deepEqual(after.projects[1], data.projects[1]);
        const a = after.projects[0].rootTasks[0];
        console.log({ manual, extra, initial, selected, saved: a.start });
        if (a.start !== (manual ? monday : friday))
          failed.push({ extra, manual });
      },
    );
assert.deepEqual(failed, []);
