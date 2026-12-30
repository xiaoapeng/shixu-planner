import assert from "node:assert/strict";
import { moveStudio } from "../../src/domain/studioCapacity.ts";
import { schedule } from "../../src/domain/plan.ts";
const dates = Array.from({ length: 780 }, (_, i) =>
  new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10),
);
const owner = "team",
  pid = "main",
  ids = ["a", "b", "c"],
  today = dates[0];
const make = (id, start, days, rate) => ({
  id,
  name: id,
  start,
  days,
  rate,
  owner,
});
let count = 0;
for (let rotation = 0; rotation < 12; rotation++) {
  const calendar = {},
    work = [];
  for (const [i, d] of dates.entries()) {
    const weekday = new Date(d + "T00:00:00Z").getUTCDay();
    const special = (i + rotation) % 19;
    if (special < 3) calendar[d] = false;
    if (special === 8) calendar[d] = true;
    if (calendar[d] ?? (weekday > 0 && weekday < 6)) work.push(d);
  }
  const anchor = (d) => work.findIndex((k) => k >= d);
  for (const gap of [0, 1, 11, 40, 92])
    for (const leading of [false, true]) {
      const first = work[112];
      const a = {
        ...make("a", work[112 + gap], 1, 0.6),
        profile: leading ? [0, 0.4, 0, 0.6] : [0.4, 0, 0.6],
      };
      const b = {
        ...make("b", first, 1.2, 1),
        delivery: {
          unit: "work",
          testDays: 2,
          repair: 0.2,
          strategy: "custom",
          profile: [0, 0.2],
        },
      };
      const c = make("c", work[121], 0.91, 0.67);
      const f = make("fixed", work[111], 0.13, 0.13);
      const studio = {
        order: [...ids, "fixed"],
        batches: [ids],
        fixed: [{ id: "fixed", from: f.start, to: f.start, rate: f.rate }],
      };
      const project = {
        id: pid,
        name: "测试",
        marks: [],
        phases: [],
        features: [],
        from: today,
        to: dates.at(-1),
        rootTasks: [a, b, c, f],
        studio,
      };
      const data = {
        calendar,
        projects: [project],
        people: [
          { id: owner, name: "周", rate: 1, role: "", windows: [], color: 0 },
        ],
      };
      const initial = structuredClone(data);
      for (const offset of [
        -147, -100, -51, -35, -25, -19, -11, -7, -4, -2, -1, 0, 1, 2, 4, 5, 7,
        9, 20, 30, 51, 95, 120, 185, 212, 245, 306, 365,
      ]) {
        const target = dates[dates.indexOf(first) + offset];
        assert.ok(target);
        const moved = moveStudio(data, pid, ids, target, today);
        const actual = moved.projects[0];
        assert.deepEqual(data, initial);
        assert.deepEqual(actual.studio, studio);
        assert.deepEqual(actual.rootTasks.at(-1), f);
        for (const [i, t] of [a, b, c].entries()) {
          const expected =
            work[anchor(target) + anchor(t.start) - anchor(first)];
          assert.deepEqual(actual.rootTasks[i], { ...t, start: expected });
          const profile = (x) =>
            schedule(x, calendar).timeline.map((slot) => slot.load);
          assert.deepEqual(profile(actual.rootTasks[i]), profile(t));
        }
        assert.deepEqual(moveStudio(moved, pid, ids, first, today), initial);
        count++;
      }
    }
}
console.log(
  count,
  "组跨月及跨年平移、反向恢复、前导暂停、双阶段和固定投入通过",
);
