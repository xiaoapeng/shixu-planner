import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import { createStudioBoard } from "../../src/ui/studio/draft.ts";
import {
  preservingCandidate,
  preview,
} from "../../src/ui/studio/assignment.ts";
const from = "2027-01-29",
  sat = "2027-01-30",
  mon = "2027-02-01",
  tue = "2027-02-02";
const required = { name: "开发", level: 2 };
const task = (id, owner, start, days) => ({
  id,
  name: id,
  owner,
  start,
  days,
  rate: 1,
});
let cases = 0,
  checks = 0;
const failures = [];
for (const weekend of [false, true])
  for (const owner of ["u0", "u1", ""])
    for (const skill of [false, true])
      for (const dependency of ["none", "early", "missing"])
        for (const rate of [0.24, 0.25, 0.26, 0.8])
          for (const dual of [false, true]) {
            const a = task("a", "u0", from, dual ? 0.9 : 0.6);
            a.profile = [0.35, 0, 0.25];
            if (dual)
              a.delivery = {
                repair: 0.3,
                strategy: "custom",
                profile: [0.1, 0.2],
                testDays: 1,
                unit: "work",
              };
            if (skill) a.skills = [required];
            const b = task("b", owner, from, 0.55);
            b.profile = [0.4, 0.15];
            if (dependency !== "none") b.predecessors = [{ id: "z", lag: 0 }];
            const p = {
              id: "p",
              name: "工作",
              from,
              to: "2027-03-31",
              features: [],
              marks: [],
              phases: [],
              rootTasks: [
                task("z", "u5", dependency === "missing" ? "" : from, 1),
                a,
                b,
              ],
            };
            const q = {
              ...p,
              id: "q",
              name: "占用",
              rootTasks: [
                task("x", "u2", from, rate),
                task("y", "u0", from, 0.8),
                task("v", "u1", tue, 0.9),
              ],
            };
            const people = Array.from({ length: 6 }, (_, i) => ({
              id: "u" + i,
              name: "成员" + i,
              role: "开发",
              color: 0,
              rate: 1,
              skills: i === 3 ? [] : [required],
              windows: i === 4 ? [{ from, to: mon, rate: 0.75 }] : [],
            }));
            const data = validate({
              calendar: { [sat]: weekend, [mon]: !weekend },
              people,
              projects: [p, q],
            });
            const ctx = createStudioBoard(
              data,
              data.projects[0],
              "2027-01-04",
            )(data.projects[0]);
            const selection = {
              ctx,
              ids: ["a", "b"],
              start: from,
              firstDay: from,
            };
            const expected = data.people
              .filter(({ id }) => {
                if (id === a.owner && id === b.owner) return false;
                const row = preview(selection, id).next().value;
                return !row.blocked && !row.refit;
              })
              .map((m) => m.id);
            for (const order of [people, [...people].reverse()]) {
              const actual = order
                .filter(preservingCandidate(selection, new Map()))
                .map((m) => m.id)
                .sort();
              if (String(actual) !== String(expected))
                failures.push({
                  weekend,
                  owner,
                  skill,
                  dependency,
                  rate,
                  dual,
                  actual,
                  expected,
                });
              checks += order.length;
            }
            cases++;
          }
console.log({ cases, checks, mismatches: failures.length });
assert.deepEqual(failures.slice(0, 3), []);
