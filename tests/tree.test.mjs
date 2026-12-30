import test from "node:test";
import assert from "node:assert/strict";
import {
  compareVersionTrees,
  profileChanges,
} from "../src/domain/versionTree.ts";
import {
  analyze,
  bounds,
  deliveryDates,
  projectEffort,
  hasTreeData,
} from "../src/domain/plan.ts";
import {
  canMoveTo,
  indexTree,
  moveNode,
  removeNode,
  splitNode,
  taskList,
  shiftSubtree,
} from "../src/domain/tree.ts";

const task = {
  id: "x",
  name: "接口实现",
  owner: "u",
  days: 1,
  rate: 1,
  start: "2027-01-04",
  description: "协议",
  baseline: "2027-01-05",
  actual: "2027-01-06",
  profile: [0.5],
};
const feature = (id, tasks = []) => ({ id, name: id, color: 1, tasks });
function project() {
  return {
    id: "p",
    name: "设备",
    from: "2027-01-04",
    to: "2027-01-07",
    phases: [],
    marks: [],
    features: [feature("a", [{ ...task }]), feature("b")],
  };
}
const ids = (nodes) => nodes.map((n) => n.id);

test("版本对比按同级实际顺序，忽略重编号、同级插入和旧版隐式类型", () => {
  const before = project();
  before.rootTasks = [{ ...task, id: "root" }];
  const after = structuredClone(before);
  after.features[0].kind = "L2";
  after.features[0].order = 20;
  after.features[1].order = 30;
  after.rootTasks[0].kind = "L3";
  after.rootTasks[0].order = 40;
  after.rootTasks.unshift({ ...task, id: "new", order: 10 });
  const compare = () => compareVersionTrees([before], [after]);
  const same = compare();
  assert.deepEqual(same.before, same.after);
  assert.equal(same.reordered.size, 0);
  after.rootTasks[1].order = 15;
  assert.deepEqual(compare().reordered.get("root"), [3, 1]);
  after.features[1].order = 18;
  assert.notDeepEqual(compare().before, compare().after);
});

test("未排期也比较逐日投入，空数组与未设置一致", () => {
  assert.deepEqual(profileChanges(undefined, []), []);
  assert.deepEqual(profileChanges([0.25, null, 0], [0.75, null]), [0, 2]);
});

test("旧计划保留顺序，跨层移动后所有祖先准确汇总叶子", () => {
  const p = project();
  const old = structuredClone(p);
  assert.equal(hasTreeData({ projects: [p] }), false);
  const { rows } = indexTree(p);
  assert.deepEqual(ids(rows), ["a", "x", "b"]);
  assert.deepEqual(
    rows.map((n) => n.kind),
    ["L2", "L3", "L2"],
  );
  assert.deepEqual(p, old);
  moveNode(p, "a", "b");
  moveNode(p, "x", "b", "a");
  assert.equal(hasTreeData({ projects: [p] }), true);
  const { byId } = indexTree(p);
  assert.deepEqual(ids(byId.get("b").children), ["x", "a"]);
  assert.deepEqual(ids(byId.get("b").leaves), ["x"]);
  assert.deepEqual(byId.get("a").leaves, []);
  moveNode(p, "x", "", "b");
  assert.deepEqual(ids(indexTree(p).roots), ["x", "b"]);
  assert.deepEqual(taskList(p, ""), [{ ...task, order: 0 }]);
  moveNode(p, "x", "a");
  assert.equal(indexTree(p).byId.get("x").depth, 2);
  removeNode(p, "b");
  assert.deepEqual(indexTree(p).rows, []);
});

test("拆分根任务保留跟踪信息、工作量和排期，父基线单独参与交付和范围", () => {
  const p = project();
  moveNode(p, "x", "");
  const data = { people: [], calendar: {}, projects: [p] };
  const model = analyze(data);
  assert.equal(model.items.get("x").feature.id, "");
  assert.equal(model.items.get("x").end, "2027-01-05");
  splitNode(p, "x", "child");
  const parent = indexTree(p).byId.get("x");
  assert.equal(parent.feature.owner, task.owner);
  assert.equal(parent.feature.description, task.description);
  assert.equal(parent.feature.baseline, task.baseline);
  assert.deepEqual(parent.leaves, [
    {
      ...task,
      lineage: ["child", "x"],
      splitFrom: "x",
      id: "child",
      kind: "子任务",
      order: 0,
    },
  ]);
  const items = [...analyze(data).items.values()];
  assert.deepEqual(
    projectEffort(items),
    projectEffort([...model.items.values()]),
  );
  parent.feature.baseline = "2027-01-12";
  assert.equal(bounds(p, analyze(data)).end, parent.feature.baseline);
  assert.deepEqual(deliveryDates(items, {}, parent.feature.baseline), {
    baseline: "2027-01-12",
    actual: "2027-01-06",
    due: "2027-01-06",
    delta: -4,
  });
});

test("拒绝重号、环、跨项目、叶子父级和错误锚点，失败不修改项目", () => {
  const p = project();
  moveNode(p, "a", "b");
  const before = structuredClone(p);
  for (const action of [
    () => moveNode(p, "b", "a"),
    () => moveNode(p, "b", "x"),
    () => moveNode(p, "x", "other"),
    () => moveNode(p, "b", "", "x"),
    () => splitNode(p, "x", "b"),
    () => splitNode(p, "b", "y"),
    () => removeNode(p, "other"),
  ]) {
    assert.throws(action, /[一-龥]/);
    assert.deepEqual(p, before);
  }
  assert.throws(() => indexTree({ ...p, rootTasks: [{ ...task }] }));
  p.features[1].parentId = "a";
  assert.throws(() => indexTree(p));
  p.features[1].parentId = "other";
  assert.throws(() => indexTree(p));
});

test("最多 32 层，移动按整棵子树的高度检查", () => {
  const p = project();
  p.features = Array.from({ length: 31 }, (_, i) => ({
    ...feature(String(i), i === 30 ? [task] : []),
    ...(i ? { parentId: String(i - 1) } : {}),
  }));
  p.features.push(feature("extra"));
  const tree = indexTree(p);
  assert.equal(tree.byId.get("x").depth, 31);
  assert.equal(canMoveTo(tree, "", "30"), true);
  assert.equal(canMoveTo(tree, "", "x"), false);
  assert.equal(canMoveTo(tree, "extra", "30"), true);
  assert.throws(() => splitNode(p, "x", "y"));
  assert.throws(() => moveNode(p, "0", "extra"));
  p.features[0].parentId = "extra";
  assert.throws(() => indexTree(p));
});

test("整树平移遵守补班、休息日和投入曲线，跳过实际完成和待排项", () => {
  const p = project();
  const child = { ...task, id: "child", actual: "", start: "2027-01-08" };
  const later = { ...child, id: "later", start: "" };
  p.features[1].tasks.push(child, later);
  moveNode(p, "b", "a");
  const original = structuredClone(p);
  const calendar = { "2027-01-09": true, "2027-01-11": false };
  assert.equal(shiftSubtree(p, "a", 2, calendar), 1);
  assert.deepEqual(child, {
    ...original.features[1].tasks[0],
    start: "2027-01-12",
  });
  assert.equal(shiftSubtree(p, "a", -2, calendar), 1);
  assert.deepEqual(p, original);
  child.start = "2099-12-30";
  p.features[0].tasks.push({ ...task, id: "first", actual: "" });
  const before = structuredClone(p);
  assert.throws(() => shiftSubtree(p, "a", 1, {}));
  assert.deepEqual(p, before);
  child.start = "2000-01-03";
  assert.throws(() => shiftSubtree(p, "a", -1, {}));
});

test("批量改期跳过下级固定投入和锁定项，普通的 0.1 投入仍可平移", () => {
  const p = project();
  const fixed = {
    id: "fixed",
    name: "3C 认证跟踪",
    owner: "u",
    start: "2027-01-04",
    rate: 0.1,
    days: 2,
  };
  p.to = "2027-01-29";
  p.features[1].tasks.push(fixed);
  moveNode(p, "b", "a");
  p.features[0].tasks.push(
    { ...fixed, id: "locked", locked: true },
    { ...fixed, id: "movable" },
  );
  p.studio = {
    order: ["x", "locked", "movable", "fixed"],
    batches: [],
    fixed: [{ id: fixed.id, from: fixed.start, to: p.to, rate: fixed.rate }],
  };
  const before = structuredClone(p);
  assert.equal(shiftSubtree(p, "a", 1, {}), 1);
  const expected = structuredClone(before);
  expected.features[0].tasks[2].start = "2027-01-05";
  assert.deepEqual(p, expected);
  assert.equal(shiftSubtree(p, "b", -1, {}), 0);
  assert.deepEqual(p, expected);
  assert.equal(shiftSubtree(p, "a", -1, {}), 1);
  assert.deepEqual(p, before);
});

test("同级混排和拆分保留原位置、类型和颜色", () => {
  const p = project();
  p.features[0].tasks.push({ ...task, id: "later", kind: "验收" });
  p.features[0].tasks[0].kind = "工单";
  moveNode(p, "b", "a", "later");
  splitNode(p, "x", "implementation");
  const tree = indexTree(p);
  assert.deepEqual(ids(tree.rows), ["a", "x", "implementation", "b", "later"]);
  assert.equal(tree.byId.get("x").kind, "工单");
  assert.equal(tree.byId.get("x").feature.color, 1);
  assert.equal(tree.byId.get("later").kind, "验收");
  moveNode(p, "x", "a");
  assert.deepEqual(ids(indexTree(p).byId.get("a").children), [
    "b",
    "later",
    "x",
  ]);
});
