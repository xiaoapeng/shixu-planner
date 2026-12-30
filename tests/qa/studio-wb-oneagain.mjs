import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const grouped of [false, true])
  for (const value of ["2027-01-29", ""])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[0].owner = "p2";
        if (grouped)
          p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            { ...p.rootTasks[3], id: "ext", owner: "p0", start: "2027-01-29" },
          ],
        });
      },
      async ({ row, btn, dialog, read }) => {
        const field = dialog.getByLabel("批次起点"),
          focus = () => row("a").locator(".studioName").click();
        await focus();
        await field.fill("2027-01-11");
        await row("a").locator(".studioOwner").click();
        const person = btn("分给林晓");
        await person.getByText(/预计/).waitFor();
        await person.click();
        await btn("撤销").click();
        await focus();
        await field.fill(value);
        await btn("重做").click();
        await focus();
        const actual = await field.inputValue();
        if (actual) await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const task = (await read()).data.projects[0].rootTasks[0];
        console.log({
          grouped,
          value,
          actual,
          saved: task.start,
          owner: task.owner,
        });
        assert.equal(task.owner, "p0");
        if (actual !== value || task.start !== (value ? "2027-02-01" : ""))
          failed.push({ grouped, value });
      },
    );
assert.deepEqual(failed, []);
