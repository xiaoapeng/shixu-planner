import assert from "node:assert/strict";
import { studio } from "./studio-wb-fixture.mjs";
import { schedule } from "../../src/domain/plan.ts";
const dates = [
  "2028-02-26",
  "2028-02-29",
  "2028-03-01",
  "2028-03-02",
  "2028-03-03",
];
const [first, leap, , last, fri] = dates;
for (const linked of [false, true])
  await studio(
    (p, data) => {
      p.from = "2028-02-01";
      p.to = "2028-03-31";
      data.calendar = { [first]: true, "2028-02-28": false };
      data.people[2].windows = [0.38, 0.55, 0.36, 0.88].map((rate, i) => ({
        from: dates[i],
        to: dates[i],
        rate,
      }));
      const [a, b, c] = p.rootTasks;
      Object.assign(a, { owner: "p2", days: 0.7 });
      if (linked) a.predecessors = [{ id: "prev", lag: 0 }];
      Object.assign(b, {
        owner: "p2",
        days: 0.12,
        predecessors: [{ id: "a", lag: 0 }],
      });
      data.projects.push({
        ...p,
        id: "ext",
        name: "外项目",
        rootTasks: [
          {
            ...c,
            id: "lock",
            owner: "p2",
            start: first,
            days: 0.96,
            rate: 0.24,
          },
          { ...c, id: "prev", owner: "p3", start: "2028-02-25" },
          { ...c, id: "filler", owner: "p1" },
        ],
        studio: {
          order: ["lock", "prev", "filler"],
          fixed: [{ id: "lock", from: first, to: last, rate: 0.24 }],
          batches: [],
        },
        overheads: [
          {
            id: "oncall",
            name: "分摊",
            scope: "custom",
            mode: "fixed",
            owner: "p2",
            from: first,
            to: last,
            days: 0.51,
          },
        ],
      });
      Object.assign(c, { owner: "p2", start: "2028-03-20" });
      p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
    },
    async ({ read, row, dialog, btn, page, openStudio }) => {
      const original = await read();
      const balance = async () =>
        await dialog
          .locator(".studioBalance [title]")
          .evaluateAll((a) => a.map((t) => t.title));
      await row("a").locator(".studioName").click();
      const check = async (vals) => {
        const titles = await balance();
        await btn("下月").click();
        titles.push(...(await balance()));
        await btn("上月").click();
        const actual = titles.filter((t) => dates.includes(t.slice(0, 10)));
        console.log(linked, actual);
        assert.deepEqual(
          actual,
          vals.map((n, i) => dates[i] + " 剩余 " + n + " 人日"),
        );
      };
      await row("c").locator(".studioName").click();
      await check([0.01, 0.18, 0, 0.51, 1]);
      await row("a").locator(".studioName").click();
      await dialog.getByLabel("批次起点").fill(first);
      await btn("确认落位").click();
      await check([0, 0, 0, 0, 0.88]);
      await btn("预览更改").click();
      await btn("确认保存").click();
      await dialog.waitFor({ state: "hidden" });
      const latest = await read();
      assert.deepEqual(latest.data.projects[1], original.data.projects[1]);
      const [a, b] = latest.data.projects[0].rootTasks;
      assert.deepEqual(
        schedule(a, latest.data.calendar).slots.map((s) => [s.day, s.load]),
        [
          [first, 0.01],
          [leap, 0.18],
          [last, 0.51],
        ],
      );
      assert.equal(b.start, fri);
      await page.reload();
      await openStudio();
      await row("a").locator(".studioName").click();
      await check([0, 0, 0, 0, 0.88]);
      assert.deepEqual((await read()).data, latest.data);
    },
  );
