import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failures = [];
const fri = "2027-01-29",
  mon = "2027-02-01";
for (const origin of ["a", "b"])
  for (const remote of [false, true])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        const [a, b, c, d] = p.rootTasks;
        a.owner = b.owner = "p2";
        c.owner = d.owner = "p0";
        c.start = p.from;
        a.days = 0.6;
        b.days = 0.9;
        data.projects.push({
          ...p,
          id: "q",
          name: "外部排班",
          rootTasks: [
            {
              ...a,
              id: "ext",
              name: "外部协作",
              start: fri,
              days: 1.1,
              profile: remote ? [0.2, 0.4, 0.5] : [0.4, 0.6, 0.1],
            },
          ],
        });
        p.studio = {
          order: [..."abcd"],
          batches: [["a", "b"], ["c"], ["d"]],
          fixed: [],
        };
      },
      async ({ row, dialog, btn, read, save, rebase }) => {
        const choose = (id) => row(id).locator(".studioName").click();
        const input = dialog.getByLabel("批次起点");
        await btn("全局").click();
        await choose(origin);
        await input.fill(fri);
        await btn("确认落位").click();
        if (remote) {
          const data = (await read()).data;
          data.projects[1].rootTasks[0].profile = [0.4, 0.6, 0.1];
          await save(data);
          await rebase();
        }
        await choose("d");
        const first = await input.inputValue();
        await btn("撤销").click();
        await choose("d");
        const undone = await input.inputValue();
        await btn("重做").click();
        await choose("d");
        const redone = await input.inputValue();
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const latest = (await read()).data;
        const dates = latest.projects[0].rootTasks.map((t) => t.start);
        const expected = origin === "b" ? mon : "2027-01-05";
        console.log({
          origin,
          remote,
          first,
          undone,
          redone,
          dates,
          profile: latest.projects[0].rootTasks[1].profile,
        });
        assert.deepEqual(
          latest.projects[1].rootTasks[0].profile,
          [0.4, 0.6, 0.1],
        );
        if (
          first !== expected ||
          redone !== expected ||
          undone !== "2027-01-05" ||
          dates[3] !== expected
        )
          failures.push({ origin, remote });
        assert.deepEqual(dates.slice(0, 3), [fri, mon, "2027-01-04"]);
      },
    );
assert.deepEqual(failures, []);
