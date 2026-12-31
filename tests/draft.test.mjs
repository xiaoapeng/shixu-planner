import test from "node:test";
import assert from "node:assert/strict";
import {
  batchTaskLabel,
  dependencyTaskLabel,
  dependencyLabels,
  milestoneCaptions,
  singleTaskLabel,
  taskOwner,
} from "../src/ui/taskLabels.ts";
import { memberLabels } from "../src/domain/names.ts";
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

test("旧版交付和技能字段换序不打断本地改期，真实修复曲线和要求变化仍须核对", () => {
  const delivery = {
    repair: 0.2,
    testDays: 2,
    strategy: "custom",
    unit: "work",
    profile: [0.12, 0.08],
  };
  const base = {
    ...task,
    delivery: Object.fromEntries(Object.entries(delivery).reverse()),
    skills: [{ level: 2, name: "集成" }],
  };
  const local = {
    ...base,
    start: "2027-01-04",
    skills: [{ name: "集成", level: 3 }],
  };
  const remote = { ...task, delivery, skills: [{ name: "集成", level: 2 }] };
  assert.deepEqual(draftChanges(base, remote), []);
  assert.deepEqual(mergeDraft(base, local, remote), {
    draft: local,
    conflicts: [],
  });
  const changed = {
    ...remote,
    delivery: { ...delivery, profile: [0.08, 0.12] },
    skills: [{ name: "测试", level: 2 }],
  };
  assert.deepEqual(mergeDraft(base, local, changed).conflicts, [
    "skills",
    "schedule",
  ]);
});

test("前置和阶段依赖按关系合并，保留本地间隔，避免字段换序误报", () => {
  for (const phases of [undefined, new Set(), new Set(["b"])]) {
    const base = { ...task, predecessors: [{ lag: 0, id: "b" }] };
    const local = { ...task, predecessors: [{ lag: 1, id: "b" }] };
    const merge = (edge) =>
      mergeDraft(base, local, { ...task, predecessors: [edge] }, [], phases);
    for (const lag of [0, 1]) {
      const merged = merge({ id: "b", lag, type: "FS" });
      assert.deepEqual(merged.conflicts, []);
      assert.equal(merged.draft.predecessors[0].lag, 1);
    }
    for (const change of [{ lag: 2 }, { type: "SS" }, { gate: "release" }]) {
      assert.deepEqual(merge({ id: "b", lag: 0, ...change }).conflicts, [
        phases?.has("b") ? "phaseDeadline" : "constraints",
      ]);
    }
  }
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

test("里程碑短名和完整日期共用编号，同日原名不能冒充带编号的另一项", () => {
  const marks = [
    { id: "ma", name: "上线", date: "2027-01-05" },
    { id: "mb", name: "上\u200b线", date: "2027-01-05" },
    { id: "mc", name: "上线（ma）", date: "2027-01-05" },
    { id: "md", name: "上线", date: "2027-01-06" },
  ];
  const labels = milestoneCaptions(marks);
  const risk = dependencyLabels(new Map(), marks);
  for (const { id, name, date } of marks) {
    const suffix = id === "md" ? "" : "（" + id + "）";
    assert.equal(labels.get(id).short, name + suffix);
    assert.equal(labels.get(id).full, name + " · " + date + suffix);
    assert.equal(labels.get(id).full, risk.mark(id));
  }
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

test("前置项路径和同日里程碑的可见名称相同时补充编号", () => {
  const sources = new Map([
    ["a", { name: "交 付", path: "平 台 / 交 付" }],
    ["b", { name: "交\n付", path: "平  台 / 交\n付" }],
    ["c", { name: "交  付（a）", path: "平 台 / 交  付（a）" }],
  ]);
  const labels = dependencyLabels(sources, [
    { id: "m1", name: "验 收", date: "2027-01-08" },
    { id: "m2", name: "验\t收", date: "2027-01-08" },
  ]);
  for (const id of sources.keys()) {
    assert.ok(labels.path(id).endsWith("（" + id + "）"));
    assert.ok(labels.path(id, true).endsWith("（" + id + "）"));
  }
  for (const id of ["m1", "m2"])
    assert.ok(labels.mark(id).endsWith("（" + id + "）"));
});

test("前置路径和同日里程碑识别零宽空格及等价重音，手写编号不能冒充另一项", () => {
  const sources = new Map([
    ["a", { name: "开发", path: "Café / 开发" }],
    ["b", { name: "开\u200b发", path: "Cafe\u0301 / 开\u200b发" }],
    ["c", { name: "开发（a）", path: "Cafe\u0301 / 开发（a）" }],
    ["d", { name: "开发", path: "Cafe / 开发" }],
  ]);
  const labels = dependencyLabels(sources, [
    { id: "m1", name: "Café", date: "2027-01-08" },
    { id: "m2", name: "Cafe\u0301", date: "2027-01-08" },
    { id: "m3", name: "Café", date: "2027-01-09" },
  ]);
  for (const id of ["a", "b", "c"]) {
    const item = sources.get(id);
    assert.equal(labels.path(id), item.path + "（" + id + "）");
    assert.equal(labels.path(id, true), item.name + "（" + id + "）");
  }
  assert.equal(labels.path("d"), "Cafe / 开发");
  assert.equal(labels.mark("m1"), "Café · 2027-01-08（m1）");
  assert.equal(labels.mark("m2"), "Cafe\u0301 · 2027-01-08（m2）");
  assert.equal(labels.mark("m3"), "Café · 2027-01-09");
});

test("带编号的岗位不能与待分配同名成员混淆", () => {
  const names = memberLabels([{ id: "p2", name: "待分配 · 研发" }]);
  const assigned = taskOwner({ ...task, owner: "p2" }, names.get("p2"));
  const pending = (role) => taskOwner({ ...task, owner: "", role });
  assert.equal(assigned, "待分配 · 研发 · 编号 p2");
  assert.notEqual(pending("研发 · 编号 p2"), assigned);
  assert.notEqual(pending("研发 · 编号 p2"), pending("「研发 · 编号 p2」"));
  assert.equal(pending("研发"), "待分配 · 研发");
});

test("单项排期区分任务原名、未指派状态和带分隔符的负责人", () => {
  assert.equal(singleTaskLabel("开发"), "开发 · 未指派");
  assert.equal(
    singleTaskLabel("开发 · 未指派", "陈宇"),
    "「开发 · 未指派」 · 陈宇",
  );
  assert.notEqual(
    singleTaskLabel("开发 · 前端", "陈宇"),
    singleTaskLabel("开发", "前端 · 陈宇"),
  );
  assert.notEqual(singleTaskLabel("「开发」"), singleTaskLabel("开发"));
  const names = memberLabels([{ name: "未指派", id: "p1" }]);
  assert.notEqual(
    singleTaskLabel("开发", names.get("p1")),
    singleTaskLabel("开发"),
  );
});

test("批次摘要区分任务名称、列表分隔符与空批次", () => {
  const list = (...names) => names.map(batchTaskLabel).join("、");
  assert.equal(list("开发", "测试"), "开发、测试");
  assert.notEqual(list("开发、联调", "测试"), list("开发", "联调、测试"));
  assert.notEqual(list("开发 / 联调"), list("开发") + " / " + list("联调"));
  assert.notEqual(list("无"), "无");
  assert.equal(list("无\u200b"), "「无\u200b」");
  assert.notEqual(list("「无」"), list("无"));
  assert.notEqual(list("测试…"), list("测试") + "…");
});

test("依赖两端的箭头、引号和顿号属于原名，普通路径保持简洁", () => {
  const pair = (a, b) => [a, b].map(dependencyTaskLabel).join(" → ");
  const a = "项目 / 前",
    b = "项目 / 后",
    middle = "项目 / 中";
  assert.equal(pair(a, b), "项目 / 前 → 项目 / 后");
  assert.equal(
    pair(a, middle + " → " + b),
    "项目 / 前 → 「项目 / 中 → 项目 / 后」",
  );
  assert.equal(
    pair(a + " → " + middle, b),
    "「项目 / 前 → 项目 / 中」 → 项目 / 后",
  );
  assert.notEqual(dependencyTaskLabel("开发、联调"), "开发、联调");
  assert.equal(
    dependencyTaskLabel("开发，后续任务 联调"),
    "「开发，后续任务 联调」",
  );
  assert.notEqual(dependencyTaskLabel("开发 · 开发准出"), "开发 · 开发准出");
  assert.equal(
    dependencyTaskLabel("开发 · 开发\u200b准出"),
    "「开发 · 开发\u200b准出」",
  );
  assert.equal(dependencyTaskLabel("「原名」"), "「「「原名」」」");
});

test("同一前置项被多条依赖引用时复用路径，重新建图仍读取最新名称", () => {
  let reads = 0;
  const item = {
    id: "a",
    name: "开  发",
    get path() {
      reads++;
      return "组 / " + this.name;
    },
  };
  const sources = new Map([["a", item]]);
  const labels = dependencyLabels(sources, []);
  for (let i = 0; i < 200; i++) {
    assert.equal(labels.path("a"), "组 / 开 发");
    assert.equal(labels.path("a", true), "开 发");
  }
  assert.equal(reads, 1);
  item.name = "新名称";
  assert.equal(dependencyLabels(sources, []).path("a"), "组 / 新名称");
});

test("前置项原名与同路径任务补充编号后的名称重合，短名和全路径都可区分", () => {
  const sources = new Map(
    ["交付", "交付（a）", "交付", "交付（a）（b）", "交付（新版）"].map(
      (name, i) => {
        const id = "abcde"[i];
        return [id, { id, name, path: "平台 / " + name }];
      },
    ),
  );
  const labels = dependencyLabels(sources, []);
  for (const short of [true, false]) {
    const names = [...sources.keys()].map((id) => labels.path(id, short));
    assert.equal(new Set(names).size, 5);
    assert.match(names[1], /交付（a）（b）$/);
    assert.match(names[4], /交付（新版）$/);
  }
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
