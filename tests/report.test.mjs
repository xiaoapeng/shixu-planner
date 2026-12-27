import test from "node:test";
import assert from "node:assert/strict";
import { sample } from "../src/domain/sample.ts";
import * as automation from "../src/server/automation.ts";

test("报表按成员原顺序累计已排人天，筛选后仍保留跨项目冲突", () => {
  const { people } = sample();
  const from = "2027-01-04";
  const task = (id, owner, days, start = from) => ({
    id,
    name: id,
    owner,
    days,
    start,
    rate: 1,
  });
  const project = (id, tasks) => ({
    id,
    name: id,
    features: [{ id: id + "f", name: id, tasks }],
  });
  const data = {
    people,
    calendar: {},
    projects: [
      project("a", [
        task("x", "p1", 1),
        task("y", "p0", 0.6),
        task("z", "p0", 0.5, ""),
        task("w", "p0", 0.55),
      ]),
      project("b", [task("v", "p1", 0.5)]),
      project("c", []),
    ],
  };
  const full = automation.report(data, {});
  assert.deepEqual(
    full.projects.map((p) => p.effort),
    [
      [
        { id: "p0", name: people[0].name, days: 1.15, months: 0.053 },
        { id: "p1", name: people[1].name, days: 1, months: 0.046 },
      ],
      [{ id: "p1", name: people[1].name, days: 0.5, months: 0.023 }],
      [],
    ],
  );
  const filtered = automation.report(data, {
    project: "b",
    owner: "p1",
    from,
    to: from,
  });
  assert.deepEqual(filtered.projects, [full.projects[1]]);
  assert.deepEqual(filtered.loads, [["p1", from, 1, 1.5]]);
  assert.deepEqual(filtered.conflicts, [
    {
      day: from,
      person: people[1].name,
      limit: 1,
      used: 1.5,
      tasks: [
        ["a", "x", 1],
        ["b", "v", 0.5],
      ],
    },
  ]);
  assert.deepEqual(automation.conflictReport(data), full.conflicts);
});
