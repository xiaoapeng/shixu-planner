import test from "node:test";
import assert from "node:assert/strict";
import { dependencyLabels } from "../src/ui/taskLabels.ts";
import { dependencyGraph } from "../src/domain/relations.ts";
import { sample } from "../src/domain/sample.ts";
import {
  draftTarget,
  draftChanges,
  mergeDraft,
  scheduleChoice,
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

test("多次未确认提交后改回原值，跳版合并只要求核对曾提交且仍不同的字段", () => {
  const remote = { ...task, name: "第一笔", rate: 0.35, description: markdown };
  const attempted = ["name", "schedule", "role"];
  const merged = mergeDraft(
    task,
    task,
    remote,
    [],
    undefined,
    false,
    attempted,
  );
  assert.deepEqual(merged.conflicts, ["name", "schedule"]);
  assert.deepEqual(merged.draft, { ...task, description: markdown });
  const converged = mergeDraft(
    task,
    task,
    { ...task, description: markdown },
    [],
    undefined,
    false,
    attempted,
  );
  assert.deepEqual(converged.conflicts, []);
});

test("提交回读规范化名称、类别与岗位后，后续本地编辑不与本人提交冲突", () => {
  const submitted = {
    ...task,
    name: " 第一笔 ",
    kind: " 接口 ",
    role: " 开发 ",
  };
  const saved = { ...task, name: "第一笔", kind: "接口", role: "开发" };
  const local = { ...submitted, name: task.name, kind: "联调", role: "研发" };
  const merged = mergeDraft(submitted, local, saved);
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(merged.draft, local);
  assert.deepEqual(
    draftChanges(
      { ...task, description: "正文 " },
      { ...task, description: "正文" },
    ),
    ["description"],
  );
});

test("冲突核对按实际冻结投入判定，允许冻结期外的调整与非工作日规范化", () => {
  const current = {
    ...task,
    start: "2027-01-04",
    rate: 0.5,
    days: 4,
    profile: [],
  };
  const local = { ...current, rate: 0.25 };
  const freeze = { until: "2027-01-08", calendar: {} };
  assert.equal(scheduleChoice(current, local, false, freeze).keep, undefined);
  assert.equal(
    scheduleChoice(current, local, false, { ...freeze, until: "2027-01-02" })
      .keep,
    local,
  );
  assert.ok(
    scheduleChoice(current, { ...current, start: "2027-01-03" }, false, freeze)
      .keep,
  );
  assert.ok(
    scheduleChoice(current, { ...current, days: 5 }, false, freeze).keep,
  );
  assert.equal(
    scheduleChoice(current, { ...current, owner: "p2" }, false, freeze).keep,
    undefined,
  );
});

test("未通过校验的排期原文参与冲突判断，保留其他字段合并和未决冲突", () => {
  const edited = { ...task, name: "本地标题" };
  const latest = { ...task, description: "异端说明" };
  const clean = mergeDraft(task, edited, latest, [], undefined, true);
  assert.deepEqual(clean.conflicts, []);
  assert.equal(clean.draft.description, "异端说明");
  for (const patch of [
    { days: 2 },
    { rate: 0.5 },
    { delivery: { repair: 1 } },
  ]) {
    const remote = { ...latest, ...patch };
    const result = mergeDraft(task, edited, remote, [], undefined, true);
    assert.deepEqual(result.conflicts, ["schedule"]);
    assert.deepEqual(result.draft, {
      ...edited,
      description: latest.description,
    });
    const next = mergeDraft(
      remote,
      result.draft,
      { ...remote, description: "第二次更新" },
      result.conflicts,
      undefined,
      true,
    );
    assert.deepEqual(next.conflicts, ["schedule"]);
    assert.equal(next.draft.description, "第二次更新");
  }
  const locked = { ...latest, locked: true };
  const result = mergeDraft(task, edited, locked, [], undefined, true);
  assert.deepEqual(result.conflicts, ["schedule"]);
  assert.equal(result.draft.locked, true);
  assert.equal(result.draft.name, edited.name);
  assert.deepEqual(mergeDraft(task, edited, locked).conflicts, []);
});

test("远端锁定时只有本地受保护的排期修改需要核对，基础信息可继续合并", () => {
  const locked = { ...task, locked: true };
  for (const patch of [
    { days: 1.25 },
    { rate: 0.75 },
    { profile: [0.5] },
    { start: "2027-01-04" },
    { owner: "b" },
    { delivery: { repair: 0.5, testDays: 3, unit: "work", strategy: "after" } },
  ]) {
    const local = { ...task, ...patch, name: "本地修改" };
    const merged = mergeDraft(task, local, locked);
    assert.deepEqual(merged.conflicts, ["schedule"]);
    assert.deepEqual(restoreField(merged.draft, locked, "schedule"), {
      ...locked,
      name: local.name,
    });
    assert.deepEqual(
      mergeDraft(task, local, { ...locked, ...patch }).conflicts,
      [],
    );
  }
  for (const patch of [{ name: "改名" }, { actual: "2027-01-05" }])
    assert.deepEqual(
      mergeDraft(task, { ...task, ...patch }, locked).conflicts,
      [],
    );
});

test("前置项按完整路径区分，重名同路径和同日同名里程碑补充编号", () => {
  const { projects } = sample();
  const p = projects[0];
  for (const t of [...p.features[0].tasks.slice(0, 2), p.features[1].tasks[0]])
    t.name = "接口验收";
  for (const m of p.marks) m.name = "提测";
  p.marks[1].date = p.marks[0].date;
  const { sources } = dependencyGraph(projects);
  const labels = dependencyLabels(sources, p.marks);
  assert.match(labels.path("at0"), /用户与账号 \/ 接口验收.*at0/);
  assert.match(labels.path("at1"), /用户与账号 \/ 接口验收.*at1/);
  assert.equal(labels.path("bt0"), "智能座舱 2.0 / 智能导航 / 接口验收");
  assert.match(labels.mark("alpham0"), /提测.*2027-01-08.*alpham0/);
  assert.match(labels.mark("alpham1"), /提测.*2027-01-08.*alpham1/);
  assert.equal(labels.mark("alpham2"), "提测 · 2027-01-28");
});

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
