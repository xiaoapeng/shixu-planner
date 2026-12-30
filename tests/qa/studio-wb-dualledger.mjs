import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { schedule, analyze, work } from "../../src/domain/plan.ts";
import {
  assignStudio,
  fixStudio,
  moveStudio,
  studioRemaining,
} from "../../src/domain/studioCapacity.ts";
const d = (n) => "2027-01-" + String(n).padStart(2, "0"),
  ids = ["dev", "next"],
  today = d(1);
let cases = 0;
for (const strategy of ["parallel", "after", "custom"])
  for (const unit of ["work", "calendar"])
    for (const testDays of [1, 2, 4])
      for (const gate of ["release", undefined])
        for (const type of ["FS", "FF"])
          for (const leave of [0, 0.21, 0.54, 1])
            for (const extra of [true, false])
              for (const amount of [0.13, 0.37]) {
                const data = sample(),
                  p = data.projects[0];
                data.projects = [p];
                data.calendar = { [d(6)]: false, [d(9)]: extra };
                data.people[2].windows = [
                  { from: d(5), to: d(5), rate: leave },
                  { from: d(8), to: d(8), rate: 0.31 },
                ];
                const delivery = {
                  strategy,
                  unit,
                  testDays,
                  repair: 0.42,
                  ...(strategy === "custom"
                    ? { profile: [0.13, 0, 0.29] }
                    : {}),
                };
                const task = { owner: "", start: "", days: 1.35, rate: 0.52 };
                Object.assign(p, {
                  marks: [],
                  phases: [],
                  features: [],
                  from: d(1),
                  to: d(31),
                  rootTasks: [
                    { ...task, id: "dev", name: "开发", delivery },
                    {
                      ...task,
                      id: "next",
                      name: "核对",
                      days: 0.67,
                      predecessors: [{ id: "dev", type, lag: 0, gate }],
                    },
                    { ...task, id: "reserve", name: "值守" },
                  ],
                });
                const reserved = fixStudio(
                  data,
                  p.id,
                  "reserve",
                  "p2",
                  d(4),
                  d(15),
                  amount,
                  today,
                );
                const assigned = assignStudio(reserved, p.id, ids, "p2", today);
                const placed = moveStudio(assigned, p.id, ids, d(4), today);
                const [a, b] = placed.projects[0].rootTasks;
                assert.deepEqual(a.delivery, delivery);
                const first = schedule(a, data.calendar),
                  second = schedule(b, data.calendar);
                const total = (slots) =>
                  slots.reduce((s, v) => s + Math.round(v.load * 100), 0);
                assert.equal(
                  total(first.slots.filter((s) => s.day <= first.release)),
                  93,
                );
                assert.equal(
                  total(first.slots.filter((s) => s.day > first.release)),
                  42,
                );
                assert.equal(total(second.slots), 67);
                const constraint = gate ? first.release : first.end;
                assert.ok(
                  type === "FS"
                    ? second.slots[0].day > constraint
                    : second.end >= constraint,
                );
                const model = analyze(placed);
                for (let i = 4; i <= 31; i++) {
                  const day = d(i),
                    cap = i === 5 ? leave : i === 8 ? 0.31 : 1;
                  const net = work(day, data.calendar)
                    ? Math.round(100 * (cap - (i <= 15 ? amount : 0)))
                    : 0;
                  const used = total(
                    [...first.slots, ...second.slots].filter(
                      (s) => s.day === day,
                    ),
                  );
                  assert.ok(
                    used <= Math.max(net, 0),
                    JSON.stringify({
                      delivery,
                      extra,
                      gate,
                      type,
                      leave,
                      amount,
                      day,
                      net,
                      used,
                    }),
                  );
                  assert.equal(
                    studioRemaining(model, "p2", day, data.calendar),
                    (net - used) / 100,
                  );
                }
                assert.deepEqual(
                  moveStudio(placed, p.id, ids, d(4), today, true),
                  placed,
                );
                cases++;
              }
console.log(cases, "组双阶段非均匀余量逐日核对通过");
