import assert from "node:assert/strict";
import { schedule, analyze } from "../../src/domain/plan.ts";
import {
  assignStudio,
  moveStudio,
  fixStudio,
  studioRemaining,
} from "../../src/domain/studioCapacity.ts";
const d = (n) => "2027-01-" + String(n).padStart(2, "0");
const task = (id, days = 1, rate = 1) => ({
  id,
  name: id,
  owner: "",
  start: "",
  days,
  rate,
});
const pid = "p",
  owner = "zhou",
  today = d(1),
  ids = ["a", "b"];
let count = 0;
for (const base of [0.37, 0.75, 1])
  for (const fixed of [0.01, 0.13, 0.2])
    for (const support of [0.01, 0.1])
      for (const rate of [0.25, 0.41, 1])
        for (const dayOff of [true, false])
          for (const makeup of [true, false])
            for (const fs of [false, true]) {
              const rootTasks = [
                task("a", 0.73, rate),
                task("b", 0.23),
                task("fixed"),
              ];
              if (fs) rootTasks[1].predecessors = [{ id: "a", lag: 0 }];
              const p = {
                id: pid,
                name: "主项目",
                from: d(1),
                to: d(31),
                features: [],
                marks: [],
                phases: [],
                rootTasks,
              };
              const q = {
                ...p,
                id: "q",
                name: "其它",
                rootTasks: [{ ...task("cross", 0.17), owner, start: d(4) }],
                overheads: [
                  {
                    id: "support",
                    name: "公共",
                    owner,
                    scope: "project",
                    mode: "rate",
                    rate: support,
                  },
                ],
              };
              const windows = [
                { from: d(5), to: d(5), rate: 0.28 },
                { from: d(8), to: d(8), rate: 0 },
              ];
              const calendar = { [d(6)]: !dayOff, [d(9)]: makeup };
              const data = {
                projects: [p, q],
                people: [
                  {
                    id: owner,
                    name: owner,
                    color: 0,
                    rate: base,
                    role: "",
                    windows,
                  },
                ],
                calendar,
              };
              const fixedPlan = fixStudio(
                data,
                pid,
                "fixed",
                owner,
                d(4),
                d(15),
                fixed,
                today,
              );
              const assigned = assignStudio(fixedPlan, pid, ids, owner, today);
              const before = structuredClone(assigned);
              const moved = moveStudio(assigned, pid, ids, d(4), today);
              assert.deepEqual(before, assigned);
              const tasks = moved.projects[0].rootTasks;
              assert.deepEqual(tasks[2], fixedPlan.projects[0].rootTasks[2]);
              assert.deepEqual(moved.projects[1], q);
              const model = analyze(moved);
              const loads = tasks
                .slice(0, 2)
                .map((t) => schedule(t, calendar).slots);
              if (fs) assert.ok(loads[0].at(-1).day < loads[1][0].day);
              for (const [index, t] of tasks.slice(0, 2).entries()) {
                assert.equal(
                  loads[index].reduce(
                    (s, l) => s + Math.round(100 * l.load),
                    0,
                  ),
                  Math.round(t.days * 100),
                );
                assert.ok(loads[index].every((l) => l.load <= t.rate));
              }
              for (let day = 4; day <= 15; day++) {
                const working =
                  day === 6 ? !dayOff : day === 9 ? makeup : day !== 10;
                const cap = day === 5 ? 0.28 : day === 8 ? 0 : base;
                const net = working
                  ? Math.round(
                      100 * (cap - support - fixed - (day === 4 ? 0.17 : 0)),
                    )
                  : 0;
                const used = loads
                  .flat()
                  .filter((l) => l.day === d(day))
                  .reduce((s, l) => s + Math.round(100 * l.load), 0);
                const details = {
                  base,
                  fixed,
                  support,
                  rate,
                  dayOff,
                  makeup,
                  fs,
                  day,
                  net,
                  used,
                };
                assert.ok(used <= Math.max(0, net), JSON.stringify(details));
                assert.equal(
                  studioRemaining(model, owner, d(day), calendar),
                  (net - used) / 100,
                  JSON.stringify(details),
                );
              }
              const refit = moveStudio(moved, pid, ids, d(4), today, true);
              assert.deepEqual(refit.projects[0].rootTasks, tasks);
              count++;
            }
console.log(count, "组逐日账本检查通过");
