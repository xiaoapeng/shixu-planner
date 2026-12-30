import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { add } from "../../src/domain/plan.ts";
import { makeStudio } from "../../src/ui/studio/draft.ts";
import {
  assignmentBalance,
  assignmentRequests,
} from "../../src/ui/studio/assignment.ts";
const dates = Array.from({ length: 20 }, (_, i) => add("2027-01-28", i));
const inputs = [dates[0], dates[3], dates[7], ""];
let tests = 0,
  wrong = 0,
  example;
for (let mask = 0; mask < 32; mask++)
  for (const from of [0, 4])
    for (const day of [0, 3])
      for (const until of [-1, 1, 4]) {
        const data = sample(),
          p = data.projects[0];
        data.projects = [p];
        data.calendar = Object.fromEntries(
          dates.map((d, i) => [d, i >= 5 || !!(mask & (1 << i))]),
        );
        const order = [..."abcd"];
        Object.assign(p, {
          features: [],
          marks: [],
          phases: [],
          from: dates[from],
          to: dates.at(-1),
          freezeUntil: dates[until],
          rootTasks: order.map((id, i) => ({
            id,
            name: id,
            start: i % 2 ? dates[7 - i] : "",
            owner: "p2",
            days: 0.25,
            rate: 0.25,
            ...(i === 3 ? { profile: [0, 0] } : {}),
          })),
        });
        const ctx = makeStudio(data, p, dates[day]);
        for (const ids of [["a"], ["a", "b", "c"], ["b", "c"], ["b", "d"]])
          for (const first of inputs)
            for (const later of inputs)
              for (const focus of ["a", "c", undefined]) {
                const pending = ids.filter((id) => !ctx.task(id).start);
                const requested = new Map(
                  pending.map((id) => [id, id === "a" ? first : later]),
                );
                const startFor = pending.includes(focus) ? focus : undefined;
                const start = requested.get(startFor ?? pending[0]) ?? dates[0];
                const {date:actual} = assignmentBalance(
                  { ctx, ids, start, firstDay: dates[0], startFor, requested },
                  assignmentRequests(ctx, ids, requested).starts,
                );
                const work = dates.filter((d) => data.calendar[d]);
                const expected =
                  pending.length === 0
                    ? [
                        work.find((d) => d >= dates[6]),
                        work.filter((d) => d >= dates[4])[2],
                      ].sort()[0]
                    : [...requested.values()].includes("")
                      ? ""
                      : work.find(
                          (d) =>
                            d >= dates[Math.max(from, day, until + 1)] &&
                            d >= start,
                        );
                tests++;
                if (expected !== actual) {
                  wrong++;
                  example ??= {
                    mask,
                    from,
                    day,
                    until,
                    ids,
                    first,
                    later,
                    startFor,
                    actual,
                    expected,
                  };
                }
              }
      }
console.log({ tests, wrong, example });
assert.equal(wrong, 0);
