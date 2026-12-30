import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
const day = (i) => "2027-01-0" + i;
for (const short of [0, 5, 7, 9])
  await studio(
    (p, data) => {
      const [a, b, c, d] = p.rootTasks;
      a.owner = b.owner = "p0";
      Object.assign(a, {
        start: day(4),
        days: 0.88,
        profile: [0, 0.21, 0.32],
        delivery: {
          repair: 0.35,
          strategy: "custom",
          profile: [0.15, 0, 0.2],
          testDays: 3,
          unit: "work",
        },
      });
      Object.assign(b, {
        start: day(7),
        days: 0.58,
        profile: [0.18, 0, 0.4],
        predecessors: [{ id: "a", gate: "release", lag: 0 }],
      });
      Object.assign(c, { start: day(4), owner: "p2", days: 0.78, rate: 0.13 });
      data.calendar = { [day(9)]: true };
      data.people.find((m) => m.id === "p2").windows = [
        13, 34, 45, 46, 13, 98,
      ].map((n, i) => ({
        from: day(i + 4),
        to: day(i + 4),
        rate: (n - Number(short === i + 4)) / 100,
      }));
      data.projects.push({
        ...p,
        id: "q",
        name: "跨项目",
        rootTasks: [
          {
            ...d,
            id: "outside",
            owner: "p2",
            start: day(9),
            days: 0.25,
            rate: 0.25,
          },
        ],
      });
      p.studio = {
        order: ["a", "b", "c", "d"],
        batches: [["a", "b"]],
        fixed: [{ id: "c", from: day(4), to: day(9), rate: 0.13 }],
      };
    },
    async ({ btn, read, row, dialog }) => {
      const initial = await read();
      await row("b").locator(".studioOwner").click();
      const option = btn("分给周宁");
      await option.getByText(short ? "无法分配" : "保留原排期").waitFor();
      console.log(short, await option.innerText());
      assert.equal(await option.isDisabled(), Boolean(short));
      if (short) {
        assert.ok((await option.innerText()).includes(day(short)));
        assert.equal((await read()).revision, initial.revision);
        await btn("关闭操作面板").click();
        assert.ok(await btn("预览更改").isDisabled());
        return;
      }
      await option.click();
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const next = await read();
      assert.equal(next.revision, initial.revision + 1);
      for (const task of initial.data.projects[0].rootTasks.slice(0, 2))
        task.owner = "p2";
      assert.deepEqual(next.data, initial.data);
    },
  );
