import { studio } from "./studio-wb-fixture.mjs";
import assert from "node:assert/strict";
import { analyze } from "../../src/domain/plan.ts";
const day = (i) => "2027-01-" + String(i).padStart(2, "0");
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
      await option.getByText(short ? "按余量改派" : "保留原排期").waitFor();
      console.log(short, await option.innerText());
      assert.ok(await option.isEnabled());
      if (short) {
        assert.match(
          await option.innerText(),
          short === 5 ? /1\/13 完成/ : /1\/11 完成/,
        );
        assert.equal((await read()).revision, initial.revision);
        await btn("关闭操作面板").click();
        assert.ok(await btn("预览更改").isDisabled());
        await row("b").locator(".studioOwner").click();
        await option.getByText("按余量改派").waitFor();
      }
      await option.click();
      await btn("预览更改").click();
      assert.equal((await read()).revision, initial.revision);
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const next = await read();
      assert.equal(next.revision, initial.revision + 1);
      for (const task of initial.data.projects[0].rootTasks.slice(0, 2))
        task.owner = "p2";
      const [a, b] = initial.data.projects[0].rootTasks;
      if (short === 5) {
        a.start = day(5);
        a.profile = [0.2, 0.32, 0, 0];
        b.start = day(11);
        delete b.profile;
      }
      if (short === 7) b.profile = [0.17, 0, 0.4];
      if (short === 9) b.profile = [0.18, 0, 0.39];
      assert.deepEqual(next.data, initial.data);
      const model = analyze(next.data);
      assert.deepEqual(model.conflicts, []);
      const slots = (id) =>
        model.items.get(id).slots.map(({ day, load }) => [day, load]);
      assert.deepEqual(
        slots("a"),
        short === 5
          ? [
              [day(5), 0.2],
              [day(6), 0.32],
              [day(9), 0.01],
              [day(11), 0.15],
              [day(13), 0.2],
            ]
          : [
              [day(5), 0.21],
              [day(6), 0.32],
              [day(7), 0.15],
              [day(9), 0.2],
            ],
      );
      assert.deepEqual(
        slots("b"),
        short === 5
          ? [[day(11), 0.58]]
          : [
              [day(7), short === 7 ? 0.17 : 0.18],
              [day(9), short === 9 ? 0.39 : 0.4],
              ...(short ? [[day(11), 0.01]] : []),
            ],
      );
    },
  );
