import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const navigate = !!process.env.STUDIO_CHAIN_NAV;
const history = !!process.env.STUDIO_CHAIN_HISTORY;
const depth = Number(process.env.STUDIO_CHAIN_DEPTH ?? 0);
const same = !!process.env.STUDIO_CHAIN_SAME;
const results = [];
const fri = "2027-01-29";
for (const remote of [false, true])
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.studio = {
        order: [..."abcd"],
        batches: [["a"], ["b"], ["c"], ["d"]],
        fixed: [],
      };
      const [a, b, c, d] = p.rootTasks;
      if (depth)
        for (let i = 0; i <= depth; i++) {
          p.rootTasks.push({ ...d, id: "extra" + i, name: "附项" + i });
          p.studio.order.push("extra" + i);
        }
      a.owner = d.owner = "p2";
      if (same) a.days = 4;
      Object.assign(b, { owner: "p0", start: "2027-01-11", days: 4 });
      Object.assign(c, { owner: "p0", start: p.from });
      if (!remote) data.calendar[fri] = false;
    },
    async ({ row, dialog, btn, read, save, rebase }) => {
      const choose = (id) => row(id).locator(".studioName").click();
      const input = dialog.getByLabel("批次起点");
      await btn("全局").click();
      await choose("a");
      await input.fill(fri);
      await btn("确认落位").click();
      if (depth) {
        const button = row("extra0").locator(".studioRank");
        for (let i = 0; i < depth; i++) await button.press("ArrowDown");
      }
      if (navigate) {
        const month = dialog.getByLabel("排期月份");
        await month.fill("2027-01");
        assert.equal(await month.inputValue(), "2027-01");
      }
      await choose(same ? "a" : "b");
      await input.fill("2027-01-28");
      await btn("整体平移").click();
      if (remote) {
        const data = (await read()).data;
        data.calendar[fri] = false;
        await save(data);
        await rebase();
      }
      await choose("d");
      const first = await input.inputValue();
      if (history) {
        await btn("撤销").click();
        await choose("d");
        const undone = await input.inputValue();
        await btn("重做").click();
        await choose("d");
        console.log({
          remote,
          navigate,
          first,
          undone,
          redone: await input.inputValue(),
        });
      }
      const suggestion = await input.inputValue();
      assert.equal(suggestion, first);
      await btn("确认落位").click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.equal(latest.data.calendar[fri], false);
      const saved = latest.data.projects[0].rootTasks
        .slice(0, 4)
        .map((t) => t.start);
      if (depth)
        assert.equal(latest.data.projects[0].studio.order.at(-1), "extra0");
      console.log(JSON.stringify({ remote, suggestion, saved }));
      assert.deepEqual(saved.slice(0, 3), [
        same ? "2027-01-28" : "2027-02-01",
        same ? "2027-01-11" : "2027-01-28",
        "2027-01-04",
      ]);
      results.push([suggestion, ...saved]);
    },
  );
assert.deepEqual(results[1], results[0]);
assert.equal(results[0][0], navigate ? "2027-01-05" : "2027-02-01");
assert.equal(
  results[0].at(-1),
  navigate ? "2027-01-05" : same ? "2027-02-04" : "2027-02-02",
);
