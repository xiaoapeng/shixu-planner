import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const second of ["2027-01-29", "2027-01-13", ""])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[0].owner = p.rootTasks[1].owner = "p2";
      p.studio = { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] };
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
    async ({ row, dialog, btn, read }) => {
      const field = dialog.getByLabel("批次起点");
      const focus = (id) => row(id).locator(".studioName").click();
      await focus("a");
      await field.fill("2027-01-29");
      await focus("b");
      await field.fill(second);
      await btn("管理批次").click();
      const merge = dialog.getByRole("button", { name: /与相邻的 .* 批合并/ });
      if (await merge.isEnabled().catch(() => false)) await merge.click();
      const merged = await btn("折叠A批").isVisible();
      let input = "",
        dates = [];
      if (merged) {
        await focus("a");
        input = await field.inputValue();
        if (input) await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        dates = (await read()).data.projects[0].rootTasks
          .slice(0, 2)
          .map((t) => t.start);
      }
      console.log({ second, merged, input, dates });
      if (
        second === "2027-01-29"
          ? !merged || dates.join() !== "2027-02-01,2027-02-02"
          : merged
      )
        failed.push(second);
    },
  );
assert.deepEqual(failed, []);
