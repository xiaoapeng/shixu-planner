import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const d = (i) => "2027-01-" + String(i).padStart(2, "0");
for (const refit of [false, true])
  await studio(
    (p, data) => {
      const [a, b, , e] = p.rootTasks;
      a.owner = b.owner = "p2";
      a.days = 1.17;
      a.rate = 0.6;
      b.days = 0.43;
      b.predecessors = [{ id: a.id, lag: 0 }];
      if (refit) {
        a.start = d(18);
        b.start = d(20);
      }
      p.studio = {
        order: ["a", "b", "c", "d"],
        batches: [["a", "b"]],
        fixed: [],
      };
      data.projects.push({
        ...p,
        id: "q",
        name: "其他",
        studio: undefined,
        rootTasks: [{ ...e, name: "外部", id: "external" }],
      });
    },
    async ({ read, save, row, btn, dialog, rebase, openStudio }) => {
      const latest = await read(),
        p = latest.data.projects[0];
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill(d(4));
      await btn(refit ? "按余量重排" : "确认落位").click();
      const bars = async () =>
        row("a").locator(".studioBar span").allTextContents();
      console.log(refit, "原方案", await bars());
      assert.deepEqual(await bars(), ["0.6", "0.57"]);
      latest.data.calendar = { [d(6)]: false, [d(9)]: true };
      latest.data.people.find((t) => t.id === "p2").windows = [
        { from: d(5), to: d(5), rate: 0.35 },
        { from: d(7), to: d(7), rate: 0.24 },
      ];
      Object.assign(p.rootTasks[2], {
        owner: "p2",
        start: d(4),
        rate: 0.24,
        days: 1.44,
      });
      p.studio.fixed = [{ id: "c", from: d(4), to: d(11), rate: 0.24 }];
      Object.assign(latest.data.projects[1].rootTasks[0], {
        owner: "p2",
        start: d(4),
        rate: 0.23,
        days: 0.23,
      });
      await save(latest.data);
      const remote = await read();
      await rebase();
      console.log("重算", await bars());
      assert.deepEqual(await bars(), ["0.53", "0.11", "·", "0.53"]);
      assert.equal((await read()).revision, remote.revision);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const final = await read();
      const [a, b, c] = final.data.projects[0].rootTasks;
      assert.equal(final.revision, remote.revision + 1);
      assert.deepEqual(final.data.projects[1], remote.data.projects[1]);
      assert.deepEqual(c, remote.data.projects[0].rootTasks[2]);
      const slots = (t) =>
        schedule(t, final.data.calendar).slots.map((s) => [s.day, s.load]);
      assert.deepEqual(slots(a), [
        [d(4), 0.53],
        [d(5), 0.11],
        [d(8), 0.53],
      ]);
      assert.deepEqual(slots(b), [[d(9), 0.43]]);
      await openStudio();
      await row("a").waitFor();
      assert.deepEqual(await bars(), ["0.53", "0.11", "·", "0.53"]);
    },
  );
