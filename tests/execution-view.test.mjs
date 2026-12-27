import test from "node:test";
import assert from "node:assert/strict";
import {
  executionLabel,
  planLabel,
  changesForPerson,
} from "../src/domain/execution.ts";
import { readRoute, routePath } from "../src/ui/navigation.ts";
import { sample } from "../src/domain/sample.ts";
import { analyze } from "../src/domain/plan.ts";

test("计划和实际反馈独立，待验收不代表完成，个人书签可直接打开", () => {
  const i = analyze(sample()).items.get("at0");
  assert.equal(planLabel(i, i.start), "计划进行中");
  assert.equal(executionLabel(i.task), "未开始");
  assert.equal(executionLabel(i.task, { status: "review" }), "待验收");
  assert.equal(executionLabel({ ...i.task, actual: i.start }), "已完成");
  assert.equal(planLabel(i, "2099-01-01"), "计划期已过");
  assert.equal(readRoute("?group=demo&view=mine").view, "我的任务");
  assert.equal(
    routePath({ group: "demo", view: "我的任务", project: "" }),
    "/?group=demo&view=mine",
  );
});
test("个人变更合并按最终排期计算，相同组和账号下才显示，取消指派不透露新负责人", () => {
  const data = sample();
  const task = data.projects[0].features[0].tasks[0];
  const before = {
    id: "demo",
    me: { id: "me" },
    data,
    work: { person: task.owner },
  };
  const after = structuredClone(before);
  const current = after.data.projects[0].features[0].tasks[0];
  current.start = "2027-01-20";
  assert.match(changesForPerson(before, after).join(""), /交期/);
  assert.deepEqual(changesForPerson(before, before), []);
  assert.deepEqual(
    changesForPerson(before, { ...after, me: { id: "other" } }),
    [],
  );
  current.owner = "";
  assert.match(changesForPerson(before, after).join(""), /移出/);
});

test("登记实际完成若会使下游承诺失效，预览显示受影响工作并保留原计划", async () => {
  const { acceptanceWarnings } = await import("../src/domain/execution.ts");
  const data = sample();
  const tasks = data.projects[0].features[0].tasks;
  tasks[2].predecessors = [{ id: "at1", lag: 0 }];
  tasks[2].start = "2027-01-12";
  assert.equal(acceptanceWarnings(data, "at1", "2027-01-11").length, 0);
  assert.match(
    acceptanceWarnings(data, "at1", "2027-01-15").join(""),
    /个人中心开发/,
  );
  assert.equal(tasks[1].actual, undefined);
});
