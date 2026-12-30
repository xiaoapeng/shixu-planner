import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const editAfter of [false, true, "redo"])
  for (const value of ["2027-01-29", ""])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[2].owner = "p2";
        p.studio = { order: [..."abcd"], batches: [["c"]], fixed: [] };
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
      async ({ row, dialog, btn, read, order }) => {
        const field = dialog.getByLabel("批次起点");
        const input = async () => {
          await row("c").locator(".studioName").click();
          await field.fill(value);
        };
        if (!editAfter) await input();
        await row("a").locator(".studioRank").press("ArrowDown");
        if (editAfter === true) await input();
        assert.equal((await order()).join(""), "bacd");
        await btn("撤销").click();
        assert.equal((await order()).join(""), "abcd");
        if (editAfter === "redo") {
          await input();
          await btn("重做").click();
          assert.equal((await order()).join(""), "bacd");
        }
        await row("c").locator(".studioName").click();
        const restored = await field.inputValue();
        let saved = "";
        if (value) {
          await btn("确认落位").click();
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          saved = (await read()).data.projects[0].rootTasks[2].start;
        }
        console.log({ editAfter, value, restored, saved });
        if (restored !== value || (value && saved !== "2027-02-01"))
          failed.push({ editAfter, value });
      },
    );
assert.deepEqual(failed, []);
