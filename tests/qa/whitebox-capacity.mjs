import assert from "node:assert/strict";
import test from "node:test";
import { planUnassigned } from "../../src/domain/autoSchedule.ts";
import { validatePlan } from "../../src/server/validate.ts";
import { recommend } from "../../src/domain/staffing.ts";
import { analyze } from "../../src/domain/plan.ts";

for (const [days, rate, windows, available] of [
  [1, 0, [{ from: "2042-01-06", to: "2042-01-06", rate: 1 }], "2042-01-06"],
  [36, 0.01, [{ from: "2027-01-05", to: "2027-01-05", rate: 0 }], "2027-01-06"],
]) {
  test("起算日提前不应漏掉可行排期 " + available, () => {
    const task = {
      id: "job",
      name: "实现",
      owner: "",
      start: "",
      rate: 1,
      days,
    };
    const project = {
      id: "a",
      name: "项目甲",
      from: "2027-01-04",
      to: "2027-02-01",
      features: [],
      rootTasks: [task],
      phases: [],
      marks: [],
    };
    const data = {
      calendar: {},
      projects: [project],
      people: [{ id: "p", name: "甲", role: "", color: 0, rate, windows }],
    };
    const preview = (from) =>
      planUnassigned(data, project, {
        today: project.from,
        from,
        ids: ["job"],
        members: ["p"],
      })[0];
    validatePlan(data);
    const control = preview(available);
    assert.equal(control.blocked, "");
    const proposed = structuredClone(data);
    Object.assign(proposed.projects[0].rootTasks[0], {
      owner: control.owner,
      start: control.start,
      profile: control.profile,
    });
    validatePlan(proposed);
    const early = preview(project.from);
    console.log({
      available,
      controlEnd: control.end,
      early: early.blocked || early.end,
    });
    assert.equal(early.blocked, "");
    assert.ok(early.end <= control.end);
    const single = recommend(data, analyze(data), project, task, {
      today: project.from,
      from: project.from,
      target: project.to,
    });
    assert.equal(
      single.candidates[0]?.earliest?.end,
      early.end,
      single.blocked || "单项和批量应能找到同一最早交付日",
    );
  });
}
