import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const history = !!process.env.STUDIO_ZOOM_HISTORY;
const results = [];
const fri = "2027-01-29",
  mon = "2027-02-01";
for (const mode of ["默认", "全局"])
  for (const remote of [false, true]) {
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        p.studio = {
          order: [..."abcd"],
          batches: [["a"], ["b"], ["c"]],
          fixed: [],
        };
        const [a, b, c] = p.rootTasks;
        a.owner = c.owner = "p2";
        Object.assign(b, { owner: "p0", start: p.from });
        if (!remote) data.calendar[fri] = false;
      },
      async ({ row, dialog, btn, read, save, rebase }) => {
        const choose = (id) => row(id).locator(".studioName").click();
        const input = dialog.getByLabel("批次起点");
        await choose("a");
        await input.fill(fri);
        if (mode !== "默认") await btn(mode).click();
        await btn("确认落位").click();
        if (history) {
          await choose("b");
          await input.fill("2027-03-12");
          await btn("整体平移").click();
        }
        if (remote) {
          const data = (await read()).data;
          data.calendar[fri] = false;
          await save(data);
          await rebase();
        }
        if (history) {
          await btn("撤销").click();
          await btn("重做").click();
          await btn("撤销").click();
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
        console.log(JSON.stringify({ mode, remote, suggested, saved }));
        assert.equal(saved[0], mon);
        assert.equal(latest.data.calendar[fri], false);
        results.push([suggested, ...saved]);
      },
    );
  }
for (const result of results) assert.deepEqual(result, results[0]);
