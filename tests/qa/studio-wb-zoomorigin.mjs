import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
for (const undo of [false, true])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.studio = {
        order: [..."abcd"],
        batches: [["a"], ["b"], ["c"]],
        fixed: [],
      };
      const [a, b, c] = p.rootTasks;
      Object.assign(a, { owner: "p2", start: "2027-02-12" });
      Object.assign(b, { owner: "p0", start: p.from });
      c.owner = "p2";
    },
    async ({ row, dialog, btn, read }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await btn("全局").click();
      await choose("c");
      const before = await input.inputValue();
      await choose("a");
      if (undo) {
        await input.fill("2027-01-08");
        await btn("整体平移").click();
        await btn("撤销").click();
        assert.ok(await btn("预览更改").isDisabled());
      }
      await choose("c");
      const suggested = await input.inputValue();
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      const saved = latest.data.projects[0].rootTasks
        .slice(0, 3)
        .map((t) => t.start);
      console.log(JSON.stringify({ undo, before, suggested, saved }));
      results.push([before, suggested, ...saved]);
    },
  );
assert.deepEqual(results[1], results[0]);
