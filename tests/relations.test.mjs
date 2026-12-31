import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/domain/plan.ts";
import {
  assertDependencies,
  previewCascade,
  dependencyRisks,
  dependencyWarnings,
  allocationOrder,
  reviewCascade,
} from "../src/domain/dependencies.ts";
import { splitNode, moveNode } from "../src/domain/tree.ts";
import { makeLeaf } from "../src/domain/treeActions.ts";
import { recommend } from "../src/domain/staffing.ts";
import { assertPublishedChange } from "../src/domain/scenarios.ts";
const day = (n) => "2027-01-" + String(n).padStart(2, "0");
const edge = (id, type = "FS", lag = 0) => ({ id, type, lag });
const task = (id, d, days = 1) => ({
  id,
  name: id,
  owner: "dev",
  days,
  rate: 1,
  start: d ? day(d) : "",
});
const project = (id, features) => ({
  id,
  name: id,
  features,
  from: day(4),
  to: day(29),
  phases: [],
  marks: [],
});
function setup() {
  const a = task("a", 4, 3),
    b = task("b", 5, 2),
    c = task("c", 4, 2);
  const src = { id: "src", name: "平台", tasks: [a, b], color: 0 };
  const dest = {
    id: "dest",
    name: "上线",
    tasks: [],
    color: 0,
    predecessors: [edge("src")],
  };
  const sub = {
    id: "sub",
    name: "客户端",
    parentId: "dest",
    tasks: [c],
    color: 1,
  };
  const p = project("P", [src]),
    q = project("Q", [dest, sub]);
  const data = {
    projects: [p, q],
    calendar: {},
    people: [{ id: "dev", windows: [], rate: 1 }],
  };
  return { data, p, q, src, dest, sub, a, b, c };
}
const opts = { root: "", edit: true, today: day(1), avoid: false, delay: 0 };
test("顺延明细按全组消除同名歧义，单个受影响项也保留前置和后项编号", () => {
  for (const both of [true, false]) {
    const a = { ...task("a", 4), name: "开发" };
    const b = { ...task("b", 5), name: "验收", predecessors: [edge("a")] };
    const { data } = setup();
    data.projects = [
      {
        ...project("项目", []),
        rootTasks: [
          a,
          { ...a, id: "d" },
          b,
          {
            ...b,
            id: "c",
            predecessors: both ? [edge("a")] : [],
          },
        ],
      },
    ];
    const before = structuredClone(data);
    a.start = day(5);
    const lines = dependencyWarnings(before, data);
    assert.equal(lines.length, both ? 2 : 1);
    assert.match(lines[0], /验收 · 编号 b.*开发 · 编号 a/);
    if (both) assert.match(lines[1], /验收 · 编号 c.*开发 · 编号 a/);
  }
});

test("每项顺延按编号核对里程碑一次，保留同日同名的不同节点和全部绑定来源", () => {
  const { data, p, q, dest, sub, c } = setup();
  q.marks = ["mc", "mb"].map((id) => ({ id, date: day(5), name: "上线" }));
  c.milestoneId = sub.milestoneId = "mb";
  dest.milestoneId = "mc";
  const { graph, rows } = previewCascade(data, p, opts);
  assert.deepEqual(
    graph.lineage(c.id).map((n) => n.value.milestoneId),
    ["mb", "mb", "mc"],
  );
  assert.deepEqual(
    rows.get(c.id).marks.map((m) => m.id),
    ["mb", "mc"],
  );
});

test("同一张依赖图查询里程碑时不重复读取无关节点", () => {
  const { data, p, q, sub } = setup();
  let reads = 0;
  q.marks = [
    { id: "m", name: "交付", date: day(8) },
    {
      get id() {
        reads++;
        return "other";
      },
      name: "其他",
      date: day(9),
    },
  ];
  sub.milestoneId = "m";
  const { graph } = previewCascade(data, p, opts);
  const before = reads;
  for (const id of ["c", "sub"])
    assert.deepEqual(graph.milestones(id), [q.marks[0]]);
  assert.equal(reads, before);
});

test("四种约束采用工作日和首次正投入，正排、倒推、里程碑与跨项目联动一致", () => {
  for (const [type, start, limit] of [
    ["FS", 8, 12],
    ["SS", 5, 15],
    ["FF", 6, 14],
    ["SF", 4, 18],
  ]) {
    const { data, p, q, dest } = setup();
    dest.predecessors = [edge("src", type, 1)];
    q.marks = [{ id: "M", date: day(15), name: "发布" }];
    dest.milestoneId = "M";
    const r = previewCascade(data, p, opts);
    const c = r.rows.get("c");
    assert.equal(c.projected, day(start === 8 ? 11 : start + 1), type);
    assert.equal(c.latest, day(15));
    assert.equal(r.rows.get("a").latest, day(limit), type);
    assert.equal(r.changes.get("c") ?? day(4), day(start), type);
    assert.deepEqual(data.projects[1].features[1].tasks[0].start, day(4));
  }
});
test("旧边默认 FS。未排齐、空汇总、跨项目只读阻止错误预演，新增下级继承", () => {
  const { p, q, data, dest, src, b, sub } = setup();
  dest.predecessors = [{ id: "src", lag: 0 }];
  const run = () => previewCascade(data, p, { ...opts, root: "src", delay: 1 });
  assert.equal(run().changes.get("c"), day(8));
  sub.tasks.push(task("extra", 4));
  assert.equal(run().changes.get("extra"), day(8));
  assert.match(
    previewCascade(data, p, { ...opts, editable: ["P"] }).rows.get("c").blocked,
    /只读/,
  );
  b.start = "";
  assert.equal(run().rows.get("c").earliest, null);
  src.tasks = [];
  assert.equal(previewCascade(data, q, opts).rows.get("c").earliest, null);
});
test("拒绝隐性循环、祖孙互指、移动导致的循环，错误定位节点", () => {
  const { p, q, data, src, a, sub, dest } = setup();
  a.predecessors = [edge("c", "SS")];
  assert.throws(
    () => assertDependencies(data.projects),
    /循环.*平台|循环.*上线/,
  );
  delete a.predecessors;
  sub.predecessors = [edge("dest")];
  assert.throws(() => assertDependencies(data.projects), /上级|祖先|父子|下级/);
  delete sub.predecessors;
  dest.predecessors = [edge("src", "NO")];
  assert.throws(() => assertDependencies(data.projects), /类型/);
  dest.predecessors = [edge("src")];
  src.predecessors = [edge("sub")];
  assert.throws(() => assertDependencies([p, q]), /循环/);
  delete src.predecessors;
  q.features.push({
    id: "x",
    name: "x",
    tasks: [task("y", 5)],
    color: 0,
    predecessors: [edge("dest")],
  });
  moveNode(q, "y", "dest");
  assertDependencies(data.projects);
  moveNode(q, "x", "dest");
  assert.throws(() => assertDependencies(data.projects), /上级|祖先|父子|下级/);
});
test("拆分后原编号继续承担前置和被依赖，合并保留约束并拒绝冲突里程碑", () => {
  const { data, q, sub, c } = setup();
  c.predecessors = [edge("a", "SS")];
  const f = splitNode(q, "c", "child");
  assert.deepEqual(f.predecessors, [edge("a", "SS")]);
  assert.equal(f.tasks[0].predecessors, undefined);
  f.milestoneId = "x";
  f.tasks[0].milestoneId = "y";
  assert.throws(() => makeLeaf(q, "c", 1), /里程碑/);
  delete f.milestoneId;
  delete f.tasks[0].milestoneId;
  makeLeaf(q, "c", 1);
  assert.deepEqual(sub.tasks[0].predecessors, [edge("a", "SS")]);
  assertDependencies(data.projects);
});
test("跨项目继承约束参与人选倒排和方案发布，完成约束允许提前开工", () => {
  const { data, q, dest, c } = setup();
  data.people.push({ id: "free", rate: 1, windows: [] });
  const run = () =>
    recommend(data, analyze(data), q, c, {
      from: day(4),
      today: day(1),
      target: day(6),
    }).candidates.find((x) => x.person.id === "free");
  assert.equal(run().latest, null);
  dest.predecessors = [edge("src", "FF")];
  assert.equal(run().latest.start, day(5));
  assert.equal(run().earliest.end, day(6));
  c.start = day(5);
  const forged = structuredClone(data);
  forged.projects[0].features[0].tasks[0].profile = [0, 0];
  assert.throws(() => assertPublishedChange(data, forged, day(1)), /前置/);
});
test("同项目汇总可作前置，开始依赖跨调休，未排齐不推断完成日", () => {
  const { p, q, data, dest, b } = setup();
  p.features.push(...q.features);
  data.projects = [p];
  data.calendar[day(5)] = false;
  dest.predecessors = [edge("src", "SS", 1)];
  assert.equal(dependencyRisks(p, data.calendar).get("c").earliest, day(6));
  b.start = "";
  assert.equal(dependencyRisks(p, data.calendar).get("c").earliest, null);
});
test("保存只提示新增或加重的风险，移入移出时解释继承变化", async () => {
  const { dependencyWarnings } = await import("../src/domain/dependencies.ts");
  const { data, q, sub } = setup();
  const before = structuredClone(data);
  assert.deepEqual(dependencyWarnings(before, data), []);
  data.projects[0].features[0].tasks[0].days = 5;
  assert.match(dependencyWarnings(before, data).join(" "), /Q.*c.*工作日/);
  sub.parentId = "";
  assert.match(dependencyWarnings(before, data).join(" "), /c.*继承/);
  sub.parentId = "dest";
  q.features[0].predecessors[0].lag = NaN;
  assert.throws(() => dependencyWarnings(before, data), /间隔/);
});
test("协调试排按新日期逐级计算，逆序勾选也能跨项目接力，未选工作不动", async () => {
  const { trial } = await import("../src/domain/scenarios.ts");
  const { data, src, c } = setup();
  src.tasks = [task("a", 4, 2)];
  c.start = day(6);
  const occupied = task("fixed", 4, 2);
  data.projects[0].rootTasks = [occupied];
  const model = analyze(data);
  for (const ids of [
    ["c", "a"],
    ["a", "c"],
  ]) {
    const plan = trial(data, model, "dev", ids, day(1));
    assert.equal(plan.error, "");
    assert.equal(plan.model.items.get("a").end, day(7));
    assert.equal(plan.model.items.get("c").slots[0].day, day(8));
    assert.equal(plan.remaining, 0);
    assertPublishedChange(data, plan.data, day(1));
  }
  c.owner = "other";
  data.people.push({ id: "other", rate: 1, windows: [] });
  assert.match(
    trial(data, analyze(data), "dev", ["a"], day(1)).error,
    /Q.*c.*平台.*工作日/,
  );
});
test("完成约束保留可提前投入的空档，重排不能使其他日期新增超载", async () => {
  const { trial } = await import("../src/domain/scenarios.ts");
  const { data, src, dest } = setup();
  src.tasks = [{ ...task("a", 8), owner: "ext" }];
  data.people.push({ id: "ext", rate: 1, windows: [] });
  dest.predecessors = [edge("src", "FF")];
  data.projects[0].rootTasks = [task("fixed", 5, 3)];
  const plan = trial(data, analyze(data), "dev", ["c"], day(1));
  assert.equal(plan.error, "");
  assert.deepEqual(
    plan.model.items.get("c").slots.map((s) => s.day),
    [day(4), day(8)],
  );
  const invalid = structuredClone(plan.data);
  invalid.projects[1].features[1].tasks[0].profile = [0, 1, 0, 0];
  assert.throws(
    () => assertPublishedChange(plan.data, invalid, day(1)),
    /超载/,
  );
});
test("多前置中已有的大冲突不会掩盖另一个新增冲突", async () => {
  const { dependencyWarnings } = await import("../src/domain/dependencies.ts");
  const { data, dest, src, c } = setup();
  dest.predecessors = [edge("a"), edge("b")];
  c.start = day(7);
  src.tasks[1].days = 7;
  const next = structuredClone(data);
  next.projects[0].features[0].tasks[0].profile = [0];
  assert.throws(() => assertPublishedChange(data, next, day(1)), /前置.*a/);
  assert.match(dependencyWarnings(data, next).join(" "), /a.*工作日/);
});
test("合并仅有的执行项后外部引用保留类型和间隔", () => {
  const { p, q, data } = setup();
  const branch = splitNode(p, "a", "child");
  const dest = q.features[0];
  dest.predecessors = [edge(branch.tasks[0].id, "FF", 3)];
  makeLeaf(p, "a", 1, data.projects);
  assert.deepEqual(dest.predecessors, [edge("a", "FF", 3)]);
  assertDependencies(data.projects);
});
function handoff() {
  const { data, src, c } = setup();
  src.tasks = [task("a", 4, 2)];
  c.owner = "qa";
  c.start = day(6);
  data.people.push({ id: "qa", name: "验证", rate: 1, windows: [] });
  data.projects[0].rootTasks = [
    task("fixed", 4, 2),
    { ...task("review", 8), predecessors: [edge("dest")] },
  ];
  data.projects[1].rootTasks = [{ ...task("extra", 8), owner: "qa" }];
  data.projects.push(
    project("R", [
      {
        id: "old",
        name: "遗留",
        color: 0,
        tasks: [{ ...task("miss", null), predecessors: [edge("fixed")] }],
      },
    ]),
  );
  return data;
}
test("改期预览仅联动新增影响，跨人跨项目避让后递推，遇到保护或权限要解释", async () => {
  const { reviewCascade } = await import("../src/domain/dependencies.ts");
  const data = handoff(),
    draft = structuredClone(data);
  draft.projects[0].features[0].tasks[0].start = day(6);
  const run = (editable) => reviewCascade(data, draft, day(1), true, editable);
  const result = run();
  assert.deepEqual(
    [...result.changes],
    [
      ["c", day(11)],
      ["review", day(13)],
    ],
  );
  assert.equal(result.rows.get("c").resourceDays, 1);
  assert.equal(result.rows.get("miss").blocked, "");
  assert.match(run(["P"]).rows.get("c").blocked, /只读/);
  draft.projects[1].features[1].tasks[0].locked = true;
  assert.match(run().rows.get("c").blocked, /锁定/);
  assert.match(run().rows.get("review").blocked, /前置/);
});
test("用户明确选择联动才允许试排跨人顺延，保护时间、权限和未受影响项目", async () => {
  const { trial } = await import("../src/domain/scenarios.ts");
  const data = handoff(),
    m = analyze(data);
  const run = (options) =>
    trial(data, m, "dev", ["a"], day(1), "", "", options);
  assert.match(run().error, /前置/);
  assert.match(run({ editable: ["P"] }).error, /只读/);
  const r = run({ editable: ["P", "Q"] });
  assert.equal(r.error, "");
  assert.equal(r.model.items.get("c").end, day(12));
  assert.equal(r.model.items.get("review").end, day(13));
  assert.deepEqual([...r.cascade.keys()], ["c", "review"]);
  assertPublishedChange(data, r.data, day(1));
  assert.deepEqual(data, handoff());
});
test("连锁顺延解释哪条限制起作用，实际交付在周末时不能停在周五", async () => {
  const { reviewCascade } = await import("../src/domain/dependencies.ts");
  const { data, src, c } = setup();
  src.tasks = [task("a", 4)];
  c.days = 1;
  const draft = structuredClone(data);
  draft.projects[0].features[0].tasks[0].actual = day(9);
  draft.projects[1].features[0].predecessors = [edge("src", "FF")];
  const row = reviewCascade(data, draft, day(1), false).rows.get("c");
  assert.equal(row.projected, day(11));
  assert.equal(row.cause.rule.source.name, "平台");
  assert.equal(row.cause.event, day(9));
  assert.equal(row.cause.date, day(9));
});

function phaseCase(type = "FS") {
  const f = setup();
  f.p.phases = [
    { id: "test", name: "验证", date: day(11) },
    { id: "design", name: "设计", date: day(5) },
  ];
  f.dest.predecessors = [edge("design", type)];
  return f;
}
test("阶段起止约束可跨项目继承，试排与顺延共用日期，阶段不占人力", () => {
  for (const [type, date, start] of [
    ["SS", 5, 5],
    ["FS", 11, 11],
    ["FF", 10, 8],
    ["SF", 5, 4],
  ]) {
    const { p, data } = phaseCase(type);
    const r = previewCascade(data, p, opts);
    assert.equal(r.rows.size, 3);
    assert.equal(r.graph.nodes.has("design"), false);
    assert.equal(r.dates.get("test").due, day(29));
    const k = type[1] === "S" ? "start" : "finish";
    const limits = allocationOrder(["c"], r.rows, {}).limits("c", new Map());
    assert.equal(limits[k], day(date), type);
    assert.equal(r.changes.get("c") ?? day(4), day(start), type);
    assert.equal(r.rows.get("c").inScope, true);
  }
});
test("后续阶段移动改变上一阶段结束，顺延遵守休息日、只读和锁定，撤销可还原", () => {
  const { data, p, q, c } = phaseCase();
  c.start = day(11);
  const before = structuredClone(data);
  p.phases[0].date = day(12);
  assert.match(dependencyWarnings(before, data)[0], /设计/);
  const run = (editable) =>
    reviewCascade(before, data, day(1), false, editable);
  assert.equal(run().changes.get("c"), day(12));
  assert.match(run([p.id]).rows.get("c").blocked, /只读/);
  c.locked = true;
  assert.equal(run().changes.size, 0);
  delete c.locked;
  q.features[0].predecessors[0].lag = 3;
  assert.equal(run().changes.get("c"), day(15));
  assert.equal(reviewCascade(data, before, day(1), false).changes.size, 0);
  assert.equal(c.start, day(11));
});
test("阶段不允许开发准出、重复、引用已删除阶段", () => {
  const { data, p, dest } = phaseCase();
  const verify = () => assertDependencies(data.projects);
  dest.predecessors[0].gate = "release";
  assert.throws(verify, /阶段.*准出/);
  delete dest.predecessors[0].gate;
  dest.predecessors.push(edge("design", "SS"));
  assert.throws(verify, /重复/);
  dest.predecessors.pop();
  p.phases = [];
  assert.throws(verify, /解除依赖/);
});

test("组内项目不能复用阶段编号，也不能与特性重号", () => {
  const { data, p, q } = phaseCase();
  q.phases = [{ ...p.phases[0] }];
  assert.throws(() => assertDependencies(data.projects), /编号重复/);
  q.phases[0].id = "a";
  assert.throws(() => assertDependencies(data.projects), /编号重复/);
});

test("阶段前置在人选推荐和协调试排中使用同一工作日历，阶段本身保持不动", async () => {
  const { trial } = await import("../src/domain/scenarios.ts");
  const { data, p, q, c, src } = phaseCase();
  src.tasks = [task("a", 4, 2)];
  data.calendar[day(11)] = false;
  const model = analyze(data);
  const person = recommend(data, model, q, c, {
    from: day(4),
    today: day(1),
    target: day(13),
  }).candidates[0];
  assert.equal(person.earliest.start, day(12));
  assert.equal(person.latest.end, day(13));
  const plan = trial(data, model, "dev", ["c"], day(1));
  assert.equal(plan.error, "");
  assert.equal(plan.model.items.get("c").slots[0].day, day(12));
  assert.deepEqual(plan.data.projects[0].phases, p.phases);
  assertPublishedChange(data, plan.data, day(1));
});
