import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const full of [true, false])
  for (const handle of [false, true])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.rootTasks[0].owner = "p2";
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[3],
              id: "ext",
              owner: "p2",
              start: p.from,
              days: full ? 5 : 0.4,
            },
          ],
        });
        p.studio = { order: [..."abcd"], batches: [["a"]], fixed: [] };
      },
      async ({ row, btn, dialog, read }) => {
        const item = row("a");
        await item.locator(".studioName").click();
        await dialog.getByLabel("批次起点").fill("2027-01-04");
        const bar = item.locator(".studioBar");
        const original = await bar.getAttribute("title");
        assert.ok(original.includes(full ? "2027-01-11" : "2027-01-04"));
        await (handle ? item.locator(".studioHandle") : bar).press(
          "ArrowRight",
        );
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const task = (await read()).data.projects[0].rootTasks[0];
        console.log({ full, handle, original, saved: task.start });
        if (task.start !== (full ? "2027-01-12" : "2027-01-05"))
          failed.push({ full, handle });
      },
    );
assert.deepEqual(failed, []);
