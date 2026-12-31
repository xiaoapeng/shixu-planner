import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
const results = [];
const from = "2027-01-29",
  to = "2027-02-03";
for (const change of ["owner", "fixed", "removed", "calendar", "capacity"]) {
  await studio(
    (p, data) => {
      p.from = "2027-01-04";
      p.rootTasks[1].owner = "p0";
      p.studio = { order: [..."abcd"], batches: [["b"]], fixed: [] };
      data.projects.push({
        ...p,
        studio: undefined,
        id: "q",
        name: "值守",
        rootTasks: [
          {
            ...p.rootTasks[3],
            id: "ext",
            start: from,
            days: 0.3,
            rate: 0.3,
            owner: "p2",
          },
        ],
      });
    },
    async ({ row, btn, dialog, read, save, rebase }) => {
      const fields = [
        "固定投入负责人",
        "固定开始日期",
        "固定结束日期",
        "每工作日投入（人日）",
      ].map((k) => dialog.getByLabel(k));
      const enter = async () => {
        await row("b").locator(".studioName").click();
        if (await btn("编辑固定投入", dialog.locator(".studioOps")).isVisible())
          await btn("编辑固定投入", dialog.locator(".studioOps")).click();
        else {
          await btn("单项操作").click();
          await btn("将本项设为固定投入").click();
        }
      };
      await row("c").locator(".studioRank").press("ArrowDown");
      await btn("全局").click();
      await enter();
      const expected = ["p2", from, to, "0.23"];
      await fields[0].selectOption(expected[0]);
      for (let i = 1; i < 4; i++) await fields[i].fill(expected[i]);
      await fields[3].blur();
      assert.ok(await btn("应用固定投入").isEnabled());
      const next = (await read()).data,
        p = next.projects[0],
        b = p.rootTasks[1];
      if (change === "owner") b.owner = "p1";
      if (change === "fixed") {
        Object.assign(b, { start: "2027-01-12", days: 0.2, rate: 0.2 });
        p.studio.batches = [];
        p.studio.fixed = [
          { id: "b", from: b.start, to: b.start, rate: b.rate },
        ];
      }
      if (change === "removed") {
        p.rootTasks.splice(1, 1);
        p.studio.order = [..."acd"];
        p.studio.batches = [];
      }
      if (change === "calendar") next.calendar["2027-01-30"] = true;
      if (change === "capacity")
        Object.assign(next.projects[1].rootTasks[0], {
          days: 0.87,
          rate: 0.87,
        });
      await save(next);
      await rebase();
      if (change === "removed") {
        assert.ok((await row("b").count()) === 0);
        assert.ok(!(await fields[0].isVisible()));
        assert.equal((await read()).revision, 3);
        return;
      }
      if (!(await fields[0].isVisible())) await enter();
      const actual = await Promise.all(fields.map((f) => f.inputValue()));
      const summary = await dialog.locator(".studioForm").innerText();
      console.log(JSON.stringify({ change, actual, summary }));
      if (change === "owner") {
        assert.equal(actual[0], "p1");
        assert.notEqual(actual[1], from);
      } else if (change === "fixed")
        assert.deepEqual(actual, ["p0", b.start, b.start, "0.2"]);
      else if (actual.join() !== expected.join()) results.push(change);
      else {
        if (change === "capacity")
          assert.match(summary, /2027-01-29 超出 0.1 人日/);
        if (change === "calendar")
          assert.match(summary, /5 个工作日 × 0.23 = 1.15 人日/);
        await btn("应用固定投入").click();
        await btn("预览更改").click();
        await btn("确认保存").click();
        await dialog.waitFor({ state: "hidden" });
        const latest = await read(),
          saved = latest.data.projects[0];
        assert.equal(latest.revision, 4);
        assert.deepEqual(saved.studio.fixed, [
          { id: "b", from, to, rate: 0.23 },
        ]);
        assert.equal(
          saved.rootTasks[1].days,
          change === "calendar" ? 1.15 : 0.92,
        );
        assert.equal(saved.rootTasks[1].owner, "p2");
        assert.deepEqual(latest.data.projects[1], next.projects[1]);
      }
    },
  );
}
assert.deepEqual(results, []);
