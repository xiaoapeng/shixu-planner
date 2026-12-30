import assert from "node:assert/strict";
import { schedule, analyze } from "../../src/domain/plan.ts";
import { sample } from "../../src/domain/sample.ts";
import {
  studioRemaining,
  studioScope,
} from "../../src/domain/studioCapacity.ts";
import { run } from "../../src/ui/studio/draft.ts";
import { validate } from "../../src/server/validate.ts";
let count = 0,
  negative = 0;
for (const from of ["2027-12-28", "2028-02-25"]) {
  const dates = Array.from({ length: 29 }, (_, i) =>
    new Date(Date.parse(from) + 86400000 * i).toISOString().slice(0, 10),
  );
  for (let mask = 0; mask < 32; mask++)
    for (const begin of [1, 3, 4, 5])
      for (const total of [1, 2, 3, 7, 121, 305])
        for (const flip of [true, false]) {
          const data = sample(),
            p = data.projects[0];
          data.calendar = Object.fromEntries(
            dates.slice(1, 6).map((day, i) => [day, !!(mask & (1 << i))]),
          );
          data.people[2].windows = [
            { from: dates[2], to: dates[4], rate: 0.64 },
          ];
          const task = (id, owner) => ({
            id,
            name: id,
            owner,
            start: "",
            days: 1.03,
            rate: 0.52,
          });
          Object.assign(p, {
            from,
            to: dates.at(-1),
            marks: [],
            phases: [],
            rootTasks: [task("a", "p2")],
            features: [],
          });
          const q = {
            ...p,
            id: "q",
            name: "外部",
            to: dates[7],
            rootTasks: [task("b", "p0"), task("c", "p0")],
            phases: [
              { id: "first", name: "研发", date: from, color: 0 },
              { id: "second", name: "交付", date: dates[begin], color: 1 },
              { id: "third", name: "验收", date: dates[6], color: 2 },
            ],
            overheads: [
              {
                id: "o1",
                owner: "p2",
                name: "阶段",
                mode: "phases",
                scope: "project",
                rates: { first: 0.37, second: 0.63, third: 0.07 },
              },
              {
                id: "o2",
                owner: "p2",
                name: "总量",
                mode: "fixed",
                scope: "custom",
                from,
                to: dates[5],
                days: total / 100,
              },
              {
                id: "o3",
                owner: "p0",
                name: "旁支",
                mode: "rate",
                scope: "phase",
                phaseId: "second",
                rate: 0.3,
              },
            ],
          };
          if (flip) q.phases.reverse();
          data.projects = [p, q];
          const input = validate(JSON.parse(JSON.stringify(data)), data);
          const scoped = studioScope(input, p.id);
          const full = analyze(input),
            small = analyze(scoped);
          const n = 1 + Object.values(data.calendar).filter(Boolean).length;
          const expected = [];
          let cumulative = 0,
            k = 0,
            left = 103;
          for (const [i, day] of dates.entries()) {
            const week = new Date(day).getUTCDay();
            const work =
              i >= 1 && i <= 5
                ? !!(mask & (1 << (i - 1)))
                : week !== 0 && week !== 6;
            const paid =
              work && i <= 5
                ? Math.floor((2 * total * ++k + n) / (2 * n))
                : cumulative;
            const phase = i < begin ? 37 : i < 6 ? 63 : i <= 7 ? 7 : 0;
            const spare = work
              ? (i >= 2 && i <= 4 ? 64 : 100) - phase - (paid - cumulative)
              : 0;
            cumulative = paid;
            for (const model of [small, full])
              assert.equal(
                studioRemaining(model, "p2", day, input.calendar),
                spare / 100,
              );
            if (spare < 0) negative++;
            const taken = Math.max(0, Math.min(52, left, spare));
            if (taken) expected.push({ day, load: taken / 100 });
            left -= taken;
          }
          assert.equal(cumulative, total);
          assert.equal(left, 0);
          const saved = run(input, p.id, from, {
            kind: "move",
            ids: ["a"],
            start: from,
          });
          const copy = validate(JSON.parse(JSON.stringify(saved)), input);
          assert.deepEqual(copy.projects[1], input.projects[1]);
          assert.deepEqual(
            schedule(copy.projects[0].rootTasks[0], input.calendar).slots,
            expected,
          );
          count++;
        }
}
console.log({ count, negative });
