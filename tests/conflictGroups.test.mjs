import assert from "node:assert/strict";
import test from "node:test";
import { analyze, projectConflicts } from "../src/domain/plan.ts";
import { groupConflicts } from "../src/domain/conflictGroups.ts";
import { conflictItemLabels } from "../src/ui/taskLabels.ts";

test("当日投入明细区分真实完成状态和含完成标记的任务名", () => {
  const rows = [
    { id: "a", name: "验收", actual: "2027-01-04" },
    { id: "b", name: "验收" },
    { id: "c", name: "验收 · 编号 a · 已完成" },
    { id: "d", name: "验收 · 编号 a · 已完成 · 编号 c" },
  ];
  const labels = conflictItemLabels(rows);
  const text = rows.map(
    ({ id, actual }) => labels.get(id) + (actual ? " · 已完成" : ""),
  );
  assert.equal(new Set(text).size, rows.length);
});

const day = (n) => "2027-01-0" + n;
const member = (id) => ({
  id,
  name: "同名成员",
  rate: 1,
  windows: [],
  role: "开发",
  color: 0,
});
const task = (id, owner, days, rate, other = {}) => ({
  id,
  name: "同名执行项",
  owner,
  days,
  rate,
  start: day(4),
  ...other,
});
const project = (id, rootTasks, overheads = []) => ({
  id,
  name: "同名项目",
  from: day(4),
  to: day(8),
  marks: [],
  phases: [],
  features: [],
  rootTasks,
  overheads,
});
function build(projects) {
  return analyze({
    calendar: {},
    people: [member("a"), member("b")],
    projects,
  });
}
test("同名成员、项目和执行项按编号区分，非连续冲突按实际日期合并，保留首次跳转日", () => {
  const m = build([
    project("p", [
      task("p1", "a", 2, 1, { profile: [1, 0, 1] }),
      task("p2", "b", 1, 1),
    ]),
    project("q", [task("q1", "a", 1.53, 0.51), task("q2", "b", 0.12, 0.12)]),
  ]);
  const input = m.conflicts.toReversed();
  const original = structuredClone(input);
  const groups = groupConflicts(input);
  assert.deepEqual(input, original);
  assert.equal(groups.length, 2);
  const [a, b] = groups;
  assert.equal(a.person.id, "a");
  assert.equal(a.excess, 1.02);
  assert.equal(b.excess, 0.12);
  assert.deepEqual(
    a.days.map((d) => d.cell.day),
    [day(4), day(6)],
  );
  assert.deepEqual(
    a.items.map((t) => [t.item.task.id, t.load, t.first, t.count]),
    [
      ["p1", 2, day(4), 2],
      ["q1", 1.02, day(4), 2],
    ],
  );
  assert.deepEqual(groupConflicts(m.errors.get("p1")), [a]);
  assert.deepEqual(groupConflicts(projectConflicts(m, "p")), groups);
});
test("已完成只计入占用，需协调量按日封顶，纯已完成的日期和无超载单元不报冲突", () => {
  const m = build([
    project("p", [
      task("done", "a", 2, 1, { actual: day(5) }),
      task("done2", "a", 2, 1, { actual: day(5) }),
    ]),
    project("q", [task("open", "a", 0.2, 0.2), task("ok", "b", 1, 1)]),
  ]);
  const groups = groupConflicts([...m.cells.values()]);
  assert.equal(groups.length, 1);
  const [a] = groups;
  assert.equal(a.excess, 0.2);
  assert.equal(a.done, 2);
  assert.equal(a.days.length, 1);
  assert.equal(a.days[0].done, 2);
  assert.equal(a.days[0].excess, 0.2);
  assert.deepEqual(
    a.items.map((t) => t.item.task.id),
    ["open"],
  );
  assert.deepEqual(groupConflicts(projectConflicts(m, "p")), []);
});
test("公共投入与特性各汇总一次，跨日合计使用百分之一人日精度", () => {
  const fixed = {
    id: "fee",
    owner: "a",
    name: "评审",
    scope: "project",
    mode: "fixed",
    days: 5.05,
  };
  const m = build([project("p", [task("feature", "a", 0.6, 0.2)], [fixed])]);
  const [g] = groupConflicts(m.conflicts);
  assert.equal(g.items.length, 2);
  assert.equal(g.days.length, 5);
  assert.equal(g.excess, 0.65);
  assert.equal(g.items.find((t) => t.item.overhead)?.load, 5.05);
});
