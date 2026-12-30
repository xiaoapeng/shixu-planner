import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const scheduled of [false, true])
  for (const handle of scheduled ? [false, true] : [true])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[0].owner = "p2";
        if (scheduled) p.rootTasks[0].start = p.from;
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[2],
              id: "ext",
              owner: "p2",
              start: "2027-01-05",
              days: 0.4,
              rate: 0.4,
            },
          ],
        });
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      },
      async ({ row, btn, dialog, read }) => {
        const first = row("a");
        await first.locator(".studioName").click();
        const field = dialog.getByLabel("批次起点");
        await field.fill("");
        assert.ok(await btn(scheduled ? "整体平移" : "确认落位").isDisabled());
        if (scheduled) assert.ok(await btn("按余量重排").isDisabled());
        await first
          .locator(handle ? ".studioHandle" : ".studioBar")
          .press("ArrowRight");
        const after = await field.inputValue(),
          dirty = await btn("预览更改").isEnabled();
        let saved = "";
        if (dirty) {
          await btn("预览更改").click();
          await btn("确认保存").click();
          await dialog.waitFor({ state: "hidden" });
          saved = (await read()).data.projects[0].rootTasks[0].start;
        }
        console.log({ scheduled, handle, after, dirty, saved });
        if (dirty || after) failed.push({ scheduled, handle });
      },
    );
assert.deepEqual(failed, []);
