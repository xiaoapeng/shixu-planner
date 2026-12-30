import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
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
          { ...p.rootTasks[3], id: "ext", owner: "p2", start: "2027-01-28" },
        ],
      });
    },
    async ({ row, dialog, btn, read, save, rebase, order }) => {
      await row("a").locator(".studioRank").press("ArrowDown");
      const field = dialog.getByLabel("批次起点");
      await row("c").locator(".studioName").click();
      await field.fill(value);
      const remote = (await read()).data;
      remote.projects[1].rootTasks[0].start = "2027-01-29";
      await save(remote);
      await rebase();
      assert.equal((await order()).join(""), "bacd");
      await row("c").locator(".studioName").click();
      const restored = await field.inputValue();
      let saved = "";
      if (value) {
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const after = await read();
        saved = after.data.projects[0].rootTasks[2].start;
        assert.deepEqual(after.data.projects[1], remote.projects[1]);
      }
      console.log({ value, restored, saved });
      if (restored !== value || (value && saved !== "2027-02-01"))
        failed.push(value);
    },
  );
assert.deepEqual(failed, []);
