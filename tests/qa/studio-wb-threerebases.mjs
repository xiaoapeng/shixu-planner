import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const d = (i) => "2027-01-0" + i;
for (const reload of [false, true])
  await studio(
    (p, data) => {
      const [a, b, c] = p.rootTasks;
      Object.assign(a, { owner: "p2", days: 1.12, rate: 0.68 });
      Object.assign(b, {
        owner: "p2",
        days: 0.73,
        predecessors: [{ id: "a", lag: 0 }],
      });
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [{ ...c, id: "ext", name: "占用" }],
      });
      p.studio = { order: [..."abcd"], fixed: [], batches: [["a", "b"]] };
    },
    async ({ row, page, btn, dialog, read, save, rebase, openStudio }) => {
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill(d(4));
      await btn("确认落位").click();
      const bars = () => row("a").locator(".studioBar span").allTextContents();
      assert.deepEqual(await bars(), ["0.68", "0.44"]);
      await row("c").locator(".studioRank").press("ArrowDown");
      for (let i = 0; i < 3; i++) {
        const other = await read();
        if (i === 0)
          Object.assign(other.data.projects[1].rootTasks[0], {
            owner: "p2",
            start: d(4),
            days: 0.77,
            rate: 0.77,
          });
        if (i === 1)
          other.data.people[2].windows = [{ from: d(5), to: d(5), rate: 0.09 }];
        if (i === 2) other.data.calendar = { [d(6)]: false, [d(9)]: true };
        await save(other.data);
        await rebase();
        const expected = i
          ? ["0.23", "0.09", "0.68", "0.12"]
          : ["0.23", "0.68", "0.21"];
        console.log(reload, i, await bars());
        assert.deepEqual(await bars(), expected);
        if (reload) {
          await btn("退出沉浸排期").click();
          await btn("保留并退出").click();
          await page.reload();
          await openStudio();
          await row("a").waitFor();
          assert.deepEqual(await bars(), expected);
        }
        await btn("撤销").click();
        assert.deepEqual(await bars(), expected);
        await btn("重做").click();
        assert.equal((await read()).revision, other.revision + 1);
      }
      const before = await read();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      await page.reload();
      await openStudio();
      await row("a").waitFor();
      const after = await read();
      assert.equal(after.revision, before.revision + 1);
      assert.deepEqual(after.data.projects[1], before.data.projects[1]);
      const p = after.data.projects[0];
      assert.equal(p.studio.order.join(""), "abdc");
      assert.deepEqual(
        schedule(p.rootTasks[0], after.data.calendar).slots.map((s) => [
          s.day,
          s.load,
        ]),
        [
          [d(4), 0.23],
          [d(5), 0.09],
          [d(7), 0.68],
          [d(8), 0.12],
        ],
      );
      assert.equal(p.rootTasks[1].start, d(9));
    },
  );
