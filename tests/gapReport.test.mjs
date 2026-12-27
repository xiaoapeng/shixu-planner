import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/domain/plan.ts";
import { gapReport } from "../src/domain/gapReport.ts";
const day = (n) => "2027-01-" + String(n).padStart(2, "0");
const task = (id, days = 1, attrs = {}) => ({
  id,
  name: id,
  owner: "",
  role: "开发",
  start: day(4),
  rate: 1,
  days,
  ...attrs,
});
const project = (id, tasks = [], attrs = {}) => ({
  id,
  name: id + "项目",
  features: [],
  rootTasks: tasks,
  marks: [],
  phases: [],
  from: day(4),
  to: day(15),
  ...attrs,
});
const person = (id, rate = 1, attrs = {}) => ({
  id,
  name: "成员" + id,
  role: "开发",
  rate,
  windows: [],
  color: 0,
  ...attrs,
});
const mark = (id, n) => ({ id, name: id, date: day(n), color: 0 });
function build(projects, people = [], calendar = {}, baselines = {}) {
  const data = { projects, people, calendar };
  const before = structuredClone(data);
  const report = gapReport({ data, baselines }, analyze(data));
  assert.deepEqual(data, before);
  for (const key of Object.keys(report.total)) {
    const sum = (rows) =>
      +rows.reduce((n, r) => n + r.total[key], 0).toFixed(2);
    assert.equal(sum(report.projects), report.total[key], key);
    for (const p of report.projects)
      assert.equal(sum(p.phases), p.total[key], key);
  }
  return report;
}
const lines = (r, kind) =>
  r.projects.flatMap((p) =>
    p.phases.flatMap((h) => h.lines.filter((l) => !kind || l.kind === kind)),
  );
const shares = (r, kind) =>
  Object.fromEntries(r.projects.map((p) => [p.project.id, p.total[kind]]));
test("全组逐人逐日处理含公共投入、已完成占用，冲突按未完成投入分摊且不超过其总量", () => {
  const p = project("A", [
    task("done", 1, { owner: "x", actual: day(5) }),
    task("left", 0.45, { owner: "x" }),
  ]);
  const q = project("B", [], {
    overheads: [
      {
        id: "watch",
        name: "看护",
        owner: "x",
        scope: "custom",
        from: day(4),
        to: day(4),
        mode: "fixed",
        days: 0.15,
      },
    ],
  });
  const report = build([p, q], [person("x", 0.25)]);
  assert.equal(report.total.conflict, 0.6);
  assert.deepEqual(shares(report, "conflict"), { A: 0.45, B: 0.15 });
  assert.equal(report.total.noCommitment, 1);
  const conflicts = lines(report, "conflict");
  assert.equal(conflicts.length, 2);
  assert.equal(conflicts[0].person, "成员x");
  assert.match(conflicts[0].detail, /A项目/);
  assert.match(conflicts[0].detail, /B项目/);
  assert.match(conflicts[0].detail, /已完成/);
  assert.equal(
    build([project("A", [p.rootTasks[0]])], [person("x", 0.25)]).total.gap,
    0,
  );
});
test("待分配岗位余量全组只扣一次，不同日期不能互抵，不明确岗位不计短缺", () => {
  const p = project("A", [
    task("a", 0.6, { role: " UX " }),
    task("assigned", 0.5, { owner: "x", role: "其它", actual: day(4) }),
    task("unset", 0.35, { role: " " }),
  ]);
  const q = project("B", [
    task("b", 0.4, { role: "ux" }),
    task("later", 0.5, { role: "UX", start: day(5) }),
  ]);
  const r = build(
    [p, q],
    [person("x", 1, { role: "ux" }), person("z", 1, { role: "其它" })],
  );
  assert.deepEqual(shares(r, "shortage"), { A: 0.3, B: 0.2 });
  assert.equal(r.total.unassigned, 1.85);
  assert.equal(r.total.unknownRole, 0.35);
  assert.equal(r.total.gap, 1.85);
  assert.equal(r.total.noCommitment, 4);
  const sum = (kind) =>
    +lines(r, kind)
      .reduce((n, l) => n + l.days, 0)
      .toFixed(2);
  assert.equal(sum("unknownRole"), 0.35);
  assert.equal(sum("unassigned"), 1);
  assert.equal(sum("shortage"), 0.5);
  assert.ok(lines(r, "shortage").every((l) => l.day === day(4)));
});
test("分人日尾差稳定，重排项目、切分同日需求后保持项目合计", () => {
  const a = project("A", [task("a", 0.2)]),
    b = project("B", [task("b", 0.2)]),
    c = project("C", [task("c", 0.2)]);
  const people = [person("x", 0.59)];
  const expected = { A: 0.01, B: 0, C: 0 };
  const initial = build([a, b, c], people);
  assert.deepEqual(shares(initial, "shortage"), expected);
  assert.deepEqual(shares(initial, "gap"), { A: 0.2, B: 0.2, C: 0.2 });
  a.rootTasks = [task("a2", 0.1), task("a1", 0.1)];
  const split = build([c, b, a], people);
  assert.deepEqual(shares(split, "shortage"), expected);
  assert.deepEqual(shares(split, "gap"), shares(initial, "gap"));
});
test("非均匀投入跨阶段、调休、零投入、首阶段前与周期外，缺口与未排期预算分列", () => {
  const p = project(
    "A",
    [
      task("curve", 2.5, { start: day(1), profile: [0.5, 0, 1, 1] }),
      task("future", 1, { start: day(11) }),
      task("unscheduled", 2, { start: "", owner: "x" }),
      task("unknown", 0, { mode: "unknown", start: "" }),
    ],
    {
      to: day(8),
      phases: [mark("测试", 7), mark("开发", 5)],
    },
  );
  const r = build([p], [], { [day(5)]: false, [day(6)]: false });
  const map = Object.fromEntries(
    r.projects[0].phases.map((row) => [row.name, row.total]),
  );
  assert.equal(map["项目开始前"].gap, 0.5);
  assert.equal(map["测试"].gap, 2);
  assert.equal(map["项目结束后"].gap, 1);
  assert.equal(map["未排期"].undated, 2);
  assert.equal(map["未排期"].unknown, 1);
  assert.equal(r.total.gap, 3.5);
  assert.equal(r.total.noCommitment, 2);
  assert.equal(r.total.unassigned, 3.5);
  assert.equal(lines(r, "shortage").length, 4);
});
test("项目基线与继承里程碑为承诺依据，事件和自然日等待有交期无工作量，未估算单列", () => {
  const f = {
    id: "f",
    name: "分支",
    color: 0,
    milestoneId: "m",
    tasks: [task("inherited", 0, { mode: "event", start: day(9) })],
  };
  const p = project(
    "A",
    [
      task("planned", 0, { mode: "event", start: day(9) }),
      task("wait", 0, {
        mode: "wait",
        waitDays: 3,
        waitUnit: "calendar",
        start: day(8),
      }),
      task("missing", 0, { mode: "event", start: day(10), baseline: day(8) }),
      task("direct", 0, { mode: "event", milestoneId: "m" }),
      task("done", 0, { mode: "event", actual: day(4) }),
    ],
    {
      features: [f],
      phases: [mark("交付", 9)],
      marks: [mark("m", 12)],
      review: { original: 1, baseline: 2 },
    },
  );
  const b = {
    A: {
      original: { revision: 1, nodes: { missing: { due: day(10) } } },
      approved: { revision: 2, nodes: { planned: { due: day(9) } } },
    },
  };
  const r = build([p], [], {}, b);
  assert.equal(r.total.gap, 0);
  assert.equal(r.total.noCommitment, 2);
  assert.equal(
    r.projects[0].phases.find((h) => h.id === "交付").total.noCommitment,
    2,
  );
  assert.deepEqual(
    lines(r)
      .map((l) => l.item.task.id)
      .sort(),
    ["missing", "wait"],
  );
  assert.ok(
    lines(r).every(
      (l) => l.day === day(10) && l.detail.includes(day(10)) && l.days === 0,
    ),
  );
});
test("已准出仍须核对交付，显式释放的预留不计待分配，未释放的修复参与冲突", () => {
  const delivery = {
    repair: 1,
    unit: "work",
    testDays: 1,
    strategy: "after",
    actual: day(9),
    freeDevelopment: day(4),
  };
  const p = project("A", [
    task("pre", 3, { delivery }),
    task("reserved", 3, { delivery, owner: "x" }),
    task("compete", 1, { start: day(7), owner: "x" }),
  ]);
  const r = build([p], [person("x")]);
  assert.equal(r.total.unassigned, 2);
  assert.equal(r.total.conflict, 1);
  assert.equal(r.total.shortage, 2);
  assert.equal(r.total.gap, 3);
  assert.equal(
    lines(r, "noCommitment").find((l) => l.item.task.id === "pre").day,
    day(9),
  );
  assert.ok(lines(r).every((l) => l.day !== day(5)));
});
test("已有起点但无法推算结束日时列为交期待核对，不默认为已落实", () => {
  const r = build([project("A", [task("late", 2, { start: "2099-12-31" })])]);
  assert.equal(r.total.noCommitment, 1);
  assert.match(lines(r, "noCommitment")[0].detail, /无法推算/);
});

test("同岗空闲不抵消已排未指派缺口，未填岗位仍计入，完成项和未排期不计", () => {
  const r = build(
    [
      project("A", [
        task("a", 2),
        task("b", 0.6, { role: "" }),
        task("c", 1, { start: "" }),
        task("d", 3, { actual: day(6) }),
      ]),
    ],
    [person("z")],
  );
  assert.equal(r.total.gap, 2.6);
  assert.equal(r.total.unassigned, 2.6);
  assert.equal(r.total.unknownRole, 0.6);
  assert.equal(r.total.shortage, 0);
  assert.equal(r.total.undated, 1);
});

test("逐日分摊后按特性合并，不重复计算同日余量、短缺或交期风险，保留暂停与跨阶段", async () => {
  const { gapCards } = await import("../src/domain/gapCards.ts");
  const p = project(
    "A",
    [
      task("a", 2.25, { profile: [1, 0, 0.75, 0.5] }),
      task("b", 0.5, { name: "a", role: "" }),
    ],
    { phases: [mark("规划", 4), mark("研发", 6)] },
  );
  const r = build([p], [person("z", 0.5)]);
  const cards = gapCards(lines(r));
  assert.equal(cards.length, 2);
  const card = cards.find((c) => c.item.task.id === "a");
  assert.equal(card.total.unassigned, 2.25);
  assert.equal(card.total.shortage, 0.75);
  assert.equal(card.total.noCommitment, 1);
  assert.deepEqual(
    card.dates.map((d) => [d.day, d.total.gap]),
    [
      [day(4), 1],
      [day(6), 0.75],
      [day(7), 0.5],
    ],
  );
  assert.equal(cards[1].total.unknownRole, 0.5);
});

test("按分支筛选不能重新分摊岗位余量或冲突，未选项目的占用仍保留", () => {
  const data = {
    projects: [
      project("A", [task("a"), task("b")]),
      project("B", [task("c", 0.5, { owner: "x" })]),
    ],
    people: [person("x")],
    calendar: {},
  };
  const r = gapReport({ data }, analyze(data), new Set(["a"]));
  assert.equal(r.total.gap, 1);
  assert.equal(r.total.shortage, 0.75);
  assert.deepEqual([...new Set(lines(r).map((l) => l.item.task.id))], ["a"]);
});
