import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { add, work, schedule } from "../../src/domain/plan.ts";
import { reviewCascade } from "../../src/domain/dependencies.ts";
const failures = [];
let trials = 0;
for (const type of ["FS", "FF", "SS", "SF"])
  for (const strategy of ["simple", "parallel", "custom", "after"])
    for (const unit of ["calendar", "work"])
      for (const testDays of [1, 3, 6])
        for (const lead of [false, true])
          for (const shift of [false, true])
            for (const load of [0, 33, 57, 74, 99]) {
              const data = sample(),
                p = data.projects[0];
              const calendar = shift
                ? { "2027-01-30": true, "2027-02-01": false }
                : {};
              data.calendar = calendar;
              const task = {
                name: "原任务",
                id: "a",
                days: 2,
                rate: 1,
                owner: "p2",
                start: "2027-01-04",
              };
              Object.assign(p, {
                features: [],
                rootTasks: [task],
                marks: [],
                phases: [],
                from: "2027-01-01",
                to: "2027-03-31",
              });
              const t = {
                ...task,
                name: "联动",
                id: "b",
                days: strategy === "simple" ? 0.8 : 1.17,
                rate: 0.5,
                owner: "p0",
                start: "2027-01-06",
                profile: lead ? [0, 0.3, 0.5] : [0.3, 0.5],
                predecessors: [{ id: "a", type, lag: 0 }],
              };
              if (strategy !== "simple")
                t.delivery = {
                  strategy,
                  unit,
                  testDays,
                  repair: 0.37,
                  ...(strategy === "custom"
                    ? { profile: [0.14, 0, 0.23] }
                    : {}),
                };
              const from = "2027-01-28";
              const days = Array.from({ length: 8 }, (_, i) =>
                add(from, i),
              ).filter((d) => work(d, calendar));
              data.projects = [
                p,
                { ...p, id: "q", name: "联动", rootTasks: [t] },
                {
                  ...p,
                  id: "r",
                  name: "占用",
                  rootTasks: load
                    ? [
                        {
                          ...task,
                          id: "c",
                          owner: "p0",
                          rate: load / 100,
                          days: (load * days.length) / 100,
                          start: from,
                        },
                      ]
                    : [],
                },
              ];
              const after = structuredClone(data);
              after.projects[0].rootTasks[0].start = "2027-01-28";
              const result = reviewCascade(data, after, "2026-12-30", true);
              const actual = result.changes.get("b");
              let expected;
              const threshold = {
                FS: shift ? "2027-01-30" : "2027-02-01",
                FF: "2027-01-29",
                SS: "2027-01-28",
                SF: "2027-01-28",
              }[type];
              for (let d = "2027-01-06"; d <= "2027-02-15"; d = add(d, 1)) {
                if (!work(d, calendar)) continue;
                const plan = schedule({ ...t, start: d }, calendar);
                if (
                  !plan.end ||
                  (type[1] === "S" ? plan.slots[0].day : plan.end) < threshold
                )
                  continue;
                if (
                  plan.slots.every(
                    ({ day, load: used }) =>
                      Math.round(100 * used) +
                        (days.includes(day) ? load : 0) <=
                      100,
                  )
                ) {
                  expected = d;
                  break;
                }
              }
              trials++;
              if (expected !== actual)
                failures.push({
                  type,
                  strategy,
                  unit,
                  testDays,
                  lead,
                  shift,
                  load,
                  expected,
                  actual,
                });
            }
console.log({
  trials,
  failed: failures.length,
  examples: failures.slice(0, 3),
});
assert.equal(failures.length, 0);
