import { groupRisks } from "../../src/domain/dependencies.ts";
import { schedule, add, work } from "../../src/domain/plan.ts";
import { validatePlan } from "../../src/server/validate.ts";
import assert from "node:assert/strict";
import test from "node:test";

for (const [strategy, testDays, profile] of [
  ["parallel", 7],
  ["after", 7],
  ["custom", 1, [0, 0, 1]],
  ["parallel", 1],
]) {
  test(
    "FS上游最晚完成日应允许下游按期交付 " + strategy + " " + testDays,
    () => {
      const a = {
        id: "a",
        name: "接口",
        owner: "",
        rate: 1,
        days: 1,
        start: "2027-01-07",
      };
      const b = {
        ...a,
        id: "b",
        name: "联调",
        days: 2,
        start: "2027-01-08",
        predecessors: [{ id: "a", type: "FS", lag: 0 }],
        delivery: { strategy, repair: 1, testDays, unit: "calendar", profile },
      };
      const p = {
        id: "p",
        name: "项目",
        from: "2027-01-04",
        to: "2027-01-15",
        phases: [],
        features: [],
        marks: [],
        rootTasks: [a, b],
      };
      const data = { calendar: {}, projects: [p], people: [] };
      validatePlan(data);
      const risk = groupRisks(data).get("a");
      let latest = "";
      for (let d = p.from; d <= p.to; d = add(d, 1)) {
        if (!work(d, {})) continue;
        const end = schedule({ ...b, start: add(d, 1) }, {}).end;
        if (end && end <= p.to) latest = d;
      }
      console.log({
        strategy,
        testDays,
        latest,
        shown: risk.latest,
        slack: risk.slack,
        status: risk.status,
      });
      assert.equal(risk.latest, latest);
    },
  );
}

test("准出截止跨周末回推时不能放宽上游约束", () => {
  const a = {
    id: "a",
    name: "设计",
    owner: "",
    rate: 1,
    days: 1,
    start: "2027-01-20",
  };
  const b = {
    ...a,
    id: "b",
    name: "开发",
    days: 2,
    start: "2027-01-21",
    predecessors: [{ id: "a", type: "FS", lag: 0 }],
    delivery: { strategy: "after", repair: 1, testDays: 1, unit: "calendar" },
  };
  const c = {
    ...a,
    id: "c",
    name: "发布",
    start: "2027-01-25",
    predecessors: [{ id: "b", type: "FS", lag: 1, gate: "release" }],
  };
  const p = {
    id: "p",
    name: "项目",
    from: "2027-01-04",
    to: "2027-01-25",
    phases: [],
    features: [],
    marks: [],
    rootTasks: [a, b, c],
  };
  const data = { calendar: {}, projects: [p], people: [] };
  validatePlan(data);
  const risks = groupRisks(data);
  for (const [id, row] of risks)
    console.log(id, row.due, row.latest, row.slack, row.status);
  assert.equal(risks.get("a").latest, "2027-01-20");
});

for (const type of ["FF", "SF"])
  test(type + " 完成下限应以截止前实际能达到的最晚交付日回推", () => {
    const a = {
      id: "a",
      name: "接口",
      owner: "",
      rate: 1,
      days: 1,
      start: "2027-01-22",
    };
    const b = {
      ...a,
      id: "b",
      name: "联调",
      days: 2,
      start: "2027-01-21",
      predecessors: [{ id: "a", type, lag: 0 }],
      delivery: { strategy: "after", repair: 0, testDays: 1, unit: "calendar" },
    };
    const p = {
      id: "p",
      name: "项目",
      from: "2027-01-04",
      to: "2027-01-25",
      phases: [],
      features: [],
      marks: [],
      rootTasks: [a, b],
    };
    const data = { calendar: {}, projects: [p], people: [] };
    validatePlan(data);
    const risk = groupRisks(data).get("a");
    assert.equal(schedule(b, {}).end, "2027-01-23");
    assert.equal(schedule({ ...b, start: "2027-01-22" }, {}).end, "2027-01-26");
    console.log(type, risk.latest, risk.slack);
    assert.equal(risk.latest, "2027-01-22");
  });
