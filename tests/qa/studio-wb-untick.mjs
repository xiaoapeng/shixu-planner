import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const value of ["2027-01-29", ""])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[2].owner = "p2";
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          { ...p.rootTasks[3], id: "ext", owner: "p2", start: "2027-01-29" },
        ],
      });
    },
    async ({ row, btn, dialog, read }) => {
      const focus = () => row("c").locator(".studioName").click();
      const field = dialog.getByLabel("批次起点");
      await focus();
      await field.fill(value);
      await row("a").locator(".studioRank").press("ArrowDown");
      const pick = row("c").locator(".studioPick");
      await pick.click();
      await pick.click({ modifiers: ["Meta"] });
      await focus();
      const cleared = await field.inputValue();
      await btn("撤销").click();
      await focus();
      const undone = await field.inputValue();
      let stored = "";
      if (undone) {
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        stored = (await read()).data.projects[0].rootTasks[2].start;
      }
      console.log({ value, cleared, undone, stored });
      if (cleared !== "2027-01-04" || undone !== cleared || stored !== cleared)
        failed.push(value);
    },
  );
assert.deepEqual(failed, []);
