import assert from "node:assert/strict";
import test from "node:test";
import {
  analyze,
  schedule,
  nextAvailable,
  overloads,
} from "../../src/domain/plan.ts";
import { validatePlan } from "../../src/server/validate.ts";
for (const holiday of [false, true])
  test("均匀顺延在一年内开工后可以跨休假完工 " + holiday, () => {
    const from = "2027-01-04",
      to = "2028-01-31";
    const task = {
      id: "a",
      name: "联调",
      owner: "x",
      start: from,
      days: 2,
      rate: 1,
    };
    const project = {
      id: "p",
      name: "项目",
      from,
      to,
      features: [],
      phases: [],
      marks: [],
      rootTasks: [task],
    };
    const person = {
      id: "x",
      name: "工程师",
      rate: 1,
      color: 1,
      role: "研发",
      windows: [{ from, to: "2027-12-31", rate: 0 }],
    };
    const calendar = holiday
      ? Object.fromEntries(
          ["04", "05", "06", "07"].map((d) => ["2028-01-" + d, false]),
        )
      : {};
    const data = { calendar, people: [person], projects: [project] };
    validatePlan(data);
    const m = analyze(data);
    const shifted = schedule({ ...task, start: "2028-01-03" }, calendar);
    assert.equal(shifted.end, holiday ? "2028-01-10" : "2028-01-04");
    assert.equal(overloads(task, m, shifted.slots).length, 0);
    assert.equal(nextAvailable(task, m, calendar), shifted.start);
  });
