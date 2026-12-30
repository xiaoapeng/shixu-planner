import test from "node:test";
import assert from "node:assert/strict";
import {
  executionLabel,
  planLabel,
  changesForPerson,
  previousStepDay,
  transitionActions,
} from "../src/domain/execution.ts";
import { readRoute, routePath } from "../src/ui/navigation.ts";
import { sample } from "../src/domain/sample.ts";
import { analyze } from "../src/domain/plan.ts";
import { workLabels } from "../src/domain/workLabels.ts";

test("历史流转词独立于按钮文案，最近一步不受后续台账更正影响", () => {
  assert.deepEqual(Object.values(transitionActions), [
    "开发准出",
    "开始修复",
    "提交回归",
    "撤回准出",
    "完整交付",
    "重新打开",
  ]);
  const event = {
    project: "p",
    task: "t",
    day: "2027-01-04",
    action: "提交回归",
  };
  const events = [
    event,
    ...Array(25).fill({ ...event, action: "登记投入", day: "2027-01-05" }),
  ];
  assert.equal(previousStepDay(events, "p", "t"), event.day);
});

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

test("个人任务、调度通知和移出记录按完整路径区分，同路径补编号", () => {
  const data = sample();
  const p = data.projects[0];
  data.projects = [p];
  const task = (id) => ({
    id,
    name: "验收",
    owner: "p0",
    days: 1,
    rate: 1,
    start: "2027-01-05",
  });
  p.features = ["网页端", "移动端"].flatMap((name, i) => [
    { id: "parent" + i, name, color: 0, tasks: [] },
    {
      id: "child" + i,
      parentId: "parent" + i,
      name: "登录",
      color: 0,
      tasks: [task("t" + i)],
    },
  ]);
  p.rootTasks = [task("front"), task("back")];
  const labels = workLabels(data);
  assert.equal(labels.get("t0").path, p.name + " / 网页端 / 登录 / 验收");
  assert.equal(labels.get("t1").path, p.name + " / 移动端 / 登录 / 验收");
  const before = {
    id: "demo",
    me: { id: "user" },
    data,
    work: { person: "p0" },
  };
  const after = structuredClone(before);
  for (const t of after.data.projects[0].rootTasks) t.days++;
  const lines = changesForPerson(before, after);
  assert.equal(new Set(lines).size, 2);
  assert.match(lines[0], /验收 · 编号 front/);
  after.data.projects[0].rootTasks = [];
  assert.match(changesForPerson(before, after)[1], /验收 · 编号 back · 已移出/);
  p.rootTasks = [task("front")];
  after.data.projects[0].rootTasks = [task("back")];
  const replacement = changesForPerson(before, after);
  assert.match(replacement[0], /验收 · 编号 back · 新增/);
  assert.match(replacement[1], /验收 · 编号 front · 已移出/);
});

test("预计准出单独变化时，即使人日、逐日负荷和交期不变，合并通知也列出新旧日期", () => {
  const data = sample();
  const [task, other] = data.projects[0].features[0].tasks;
  Object.assign(task, {
    start: "2027-01-04",
    days: 3,
    rate: 1,
    delivery: { repair: 2, testDays: 2, unit: "work", strategy: "parallel" },
  });
  other.owner = task.owner;
  const before = {
    id: "demo",
    me: { id: "me" },
    data,
    work: { person: task.owner },
  };
  const after = structuredClone(before);
  const [edited, second] = after.data.projects[0].features[0].tasks;
  Object.assign(edited.delivery, { repair: 1, testDays: 1 });
  second.days++;
  const lines = changesForPerson(before, after);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /预计准出 2027-01-04 → 2027-01-05/);
  assert.doesNotMatch(lines[0], /交期|逐日投入/);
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
