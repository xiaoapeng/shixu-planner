import test from "node:test";
import assert from "node:assert/strict";
import {
  draftTarget,
  draftChanges,
  mergeDraft,
  restoreField,
  taskToSave,
} from "../src/ui/draft.ts";

const task = {
  id: "a",
  name: "测试",
  owner: "p",
  start: "2027-01-02",
  days: 1,
  rate: 1,
  profile: [1, null],
};
const feature = { id: "f", name: "验证", color: 3, tasks: [task] };
const project = { id: "q", features: [feature] };
const markdown = "# 验收\n" + "测试".repeat(4900);

test("L2 的 Markdown 草稿合并最新配色和 L3 列表，不能恢复他人刚删除或移动的子项", () => {
  const local = { ...feature, description: markdown };
  const latest = { ...feature, color: 5, tasks: [{ ...task, id: "b" }] };
  const result = mergeDraft(feature, local, latest);
  assert.deepEqual(result.draft, { ...latest, description: markdown });
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(draftChanges(feature, { ...feature, tasks: [] }), []);
  assert.deepEqual(feature.tasks, [task]);
});

test("L3 只改描述时保留最新排期、基线和原始日期，即使日历调整后开始日期为休息日", () => {
  const local = { ...task, description: markdown };
  const latest = {
    ...task,
    days: 2,
    baseline: "2027-01-05",
    profile: [1, 1, null],
  };
  const result = mergeDraft(task, local, latest);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(taskToSave(result.draft, latest, "2027-01-04"), {
    ...latest,
    description: markdown,
  });
  assert.deepEqual(
    taskToSave(
      { ...latest, start: "2027-01-03", days: 3 },
      latest,
      "2027-01-04",
    ),
    {
      ...latest,
      days: 3,
      start: "2027-01-04",
      profile: [1, 1],
    },
  );
});

test("录入实际完成或修改计划开始时保留未调整的投入曲线", () => {
  const done = { ...task, actual: "2027-01-05" };
  assert.deepEqual(taskToSave(done, task, "2027-01-04"), done);
  const moved = { ...task, start: "2027-01-09" };
  assert.deepEqual(taskToSave(moved, task, "2027-01-11"), {
    ...moved,
    start: "2027-01-11",
  });
});

test("同改多字段时保留草稿，后续轮询不能隐式解决冲突，可单独采用最新值或保留自己的值", () => {
  const local = {
    ...task,
    description: markdown,
    name: "草稿",
    baseline: "2027-01-12",
  };
  const latest = { ...task, description: "他人的描述", name: "最新" };
  const result = mergeDraft(task, local, latest);
  assert.deepEqual(result.draft, local);
  assert.deepEqual(result.conflicts, ["name", "description"]);
  const accepted = restoreField(result.draft, latest, "name");
  const newer = { ...latest, days: 2 };
  const pending = mergeDraft(latest, accepted, newer, result.conflicts);
  assert.deepEqual(pending.conflicts, ["description"]);
  assert.deepEqual(pending.draft, { ...local, name: "最新", days: 2 });
  const mine = mergeDraft(newer, pending.draft, newer);
  assert.deepEqual(mine.conflicts, []);
  assert.equal(mine.draft.description, markdown);
  assert.deepEqual(mergeDraft(task, local, local).conflicts, []);
});

test("排期字段整体处理，避免混用新负责人和本地投入，采用最新时允许清空可选值", () => {
  const base = { ...task, description: "原文" };
  const local = {
    ...base,
    days: 3,
    actual: "2027-01-05",
    description: markdown,
  };
  const latest = { ...task, owner: "b", profile: undefined };
  const result = mergeDraft(base, local, latest);
  assert.deepEqual(result.conflicts, ["description", "schedule"]);
  assert.equal(result.draft.owner, task.owner);
  const accepted = restoreField(result.draft, latest, "schedule");
  assert.equal(accepted.actual, undefined);
  assert.equal(accepted.owner, "b");
  assert.equal(accepted.days, 1);
  assert.equal(accepted.profile, undefined);
  assert.deepEqual(
    draftChanges(latest, restoreField(accepted, latest, "description")),
    [],
  );
});

test("项目切换、特性被删除或 L3 移动时不能把草稿写回其他对象", () => {
  assert.equal(draftTarget(project, "q", "f"), feature);
  assert.equal(draftTarget(project, "q", "a", "f"), task);
  assert.equal(draftTarget(project, "other", "f"), undefined);
  assert.equal(draftTarget(project, "q", "missing"), undefined);
  assert.equal(draftTarget(project, "q", "missing", "f"), undefined);
  const moved = {
    ...project,
    features: [
      { ...feature, tasks: [] },
      { ...feature, id: "new" },
    ],
  };
  assert.equal(draftTarget(moved, "q", "a", "f"), undefined);
});

test("待分配角色与排期独立合并，等待口径和排期必须共同选择", () => {
  const base = {
    ...task,
    mode: "wait",
    waitDays: 2,
    waitUnit: "work",
    days: 0,
    profile: undefined,
  };
  const local = { ...base, waitUnit: "calendar", role: "评审" };
  const latest = { ...base, waitDays: 3, owner: "" };
  const result = mergeDraft(base, local, latest);
  assert.deepEqual(result.conflicts, ["schedule"]);
  assert.deepEqual(restoreField(result.draft, latest, "schedule"), {
    ...latest,
    role: "评审",
  });
  assert.deepEqual(draftChanges(base, { ...base, mode: "event" }), [
    "schedule",
  ]);
});

test("清空刚填的可选字段、取消锁定和撤回依赖不会留下假草稿", () => {
  const clean = {
    ...task,
    description: "",
    role: "",
    locked: false,
    skills: [],
    predecessors: [],
    actual: "",
    milestoneId: "",
  };
  assert.deepEqual(draftChanges(task, clean), []);
  assert.deepEqual(draftChanges({ ...task, description: "说明" }, clean), [
    "description",
  ]);
  assert.deepEqual(draftChanges(task, { ...clean, profile: [] }), ["schedule"]);
});
