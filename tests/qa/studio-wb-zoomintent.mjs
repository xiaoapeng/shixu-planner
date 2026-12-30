import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const remote = !!process.env.STUDIO_ZOOM_REBASE;
const results = [];
for (const mode of ["默认", "全局", "月", "周"])
  await studio(
    (p) => {
      p.from = "2027-01-04";
      p.studio = {
        order: [..."abcd"],
        batches: [["a"], ["b"], ["c"]],
        fixed: [],
      };
      const [a, b, c] = p.rootTasks;
      a.owner = c.owner = "p2";
      Object.assign(b, { owner: "p0", start: p.from });
    },
    async ({ row, dialog, btn, read, save, rebase }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await choose("a");
      await input.fill("2027-02-12");
      if (mode !== "默认") await btn(mode).click();
      await btn("确认落位").click();
      if (remote) {
        const data = (await read()).data;
        data.calendar["2027-02-01"] = false;
        data.calendar["2027-02-12"] = false;
        await save(data);
        await rebase();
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
      console.log(JSON.stringify({ mode, suggested, saved }));
      results.push([suggested, ...saved]);
      assert.equal(latest.revision, remote ? 4 : 3);
      assert.equal(saved[0], remote ? "2027-02-15" : "2027-02-12");
      assert.equal(saved[1], "2027-01-04");
      assert.equal(saved[2], suggested);
    },
  );
for (const result of results) assert.deepEqual(result, results[0]);
