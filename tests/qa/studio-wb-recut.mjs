import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const failed = [];
for (const kind of ["fix", "detach", "one"])
  for (const order of ["abc", "acb", "cba"])
    await studio(
      (p, data) => {
        p.from = "2027-01-04";
        for (const t of p.rootTasks.slice(0, 3)) t.owner = "p2";
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          rootTasks: [
            {
              ...p.rootTasks[3],
              id: "ext",
              owner: "p2",
              start: "2027-01-04",
              days: 0.35,
              rate: 0.35,
            },
          ],
        });
        p.studio = { order: [..."abcd"], batches: [[..."abc"]], fixed: [] };
      },
      async ({ btn, row, read, save, rebase, dialog }) => {
        await row("b").locator(".studioName").click();
        await btn("管理批次").click();
        if (kind === "fix") {
          await btn("将本项设为固定投入").click();
          await dialog.getByLabel("固定结束日期").fill("2027-01-04");
          await btn("应用固定投入").click();
        } else
          await btn(
            kind === "one" ? "将本项独立成批" : "移出批次，保留人选和日期",
          ).click();
        const remote = (await read()).data;
        remote.projects[0].studio = {
          order: [...order, "d"],
          batches: [[...order]],
          fixed: [],
        };
        remote.projects[1].name += "更新";
        await save(remote);
        await rebase();
        if (!(await btn("预览更改").isEnabled())) {
          console.log({ kind, order, blocked: true });
          assert.equal(order, "acb");
          return;
        }
        await row("a").locator(".studioName").click();
        await btn("确认落位").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const [p, q] = (await read()).data.projects;
        assert.deepEqual(q, remote.projects[1]);
        const [a, , c] = p.rootTasks;
        console.log({
          kind,
          order,
          batches: p.studio.batches,
          a: a.start,
          c: c.start,
        });
        if (c.start) failed.push({ kind, order });
      },
    );
assert.deepEqual(failed, []);
