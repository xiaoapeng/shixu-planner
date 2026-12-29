import assert from "node:assert/strict";
import test from "node:test";
import { sample } from "../src/domain/sample.ts";
import { analyze, projectEffort, schedule } from "../src/domain/plan.ts";
import { indexTree, moveNode } from "../src/domain/tree.ts";
import {
  destination,
  outline,
  splitEffort,
  makeLeaf,
} from "../src/domain/treeActions.ts";

test("旧树顺序、搜索祖先、折叠和根叶不重复统计", () => {
  const data = sample(),
    p = data.projects[0],
    before = projectEffort([...analyze(data).items.values()]);
  const rows = (query = "", fold = []) =>
    outline(
      indexTree(p),
      fold,
      (n) => n.name.includes(query),
      () => true,
    );
  assert.deepEqual(
    rows()
      .slice(0, 3)
      .map((n) => n.id),
    ["a", "at0", "at1"],
  );
  moveNode(p, "b", "a");
  moveNode(p, "at1", "", "a");
  assert.deepEqual(
    rows("地图引擎").map((n) => n.id),
    ["a", "b", "bt0"],
  );
  assert.ok(!rows("", ["a"]).some((n) => n.id === "bt0"));
  assert.equal(rows()[0].id, "at1");
  assert.deepEqual(projectEffort([...analyze(data).items.values()]), before);
  const tree = indexTree(p);
  assert.throws(() => destination(tree, "a", "b", "inside"));
  assert.deepEqual(destination(tree, "bt0", "at0", "before"), {
    parentId: "a",
    beforeId: "at0",
  });
});

test("拆分不均匀投入保留每日用量、承诺、描述，单项汇总可收回执行项", () => {
  const data = sample(),
    p = data.projects[0],
    t = p.features[0].tasks[0];
  t.profile = [0.5, 0, 0.75, 1, 0.5];
  t.baseline = "2027-01-10";
  t.description = "原始需求";
  const before = schedule(t, data.calendar);
  splitEffort(p, t.id, ["u1", "u2"], 1.1, data.calendar);
  const children = indexTree(p).byId.get(t.id).leaves;
  assert.equal(children.length, 2);
  assert.equal(children[1].days, 2.9);
  const daily = new Map();
  for (const child of children)
    for (const slot of schedule(child, data.calendar).slots)
      daily.set(
        slot.day,
        (daily.get(slot.day) || 0) + Math.round(slot.load * 100),
      );
  assert.deepEqual(
    [...daily],
    before.slots.map((s) => [s.day, Math.round(s.load * 100)]),
  );
  assert.equal(indexTree(p).byId.get(t.id).feature.description, "原始需求");
  assert.throws(() => makeLeaf(p, t.id, 1));
  moveNode(p, "u2", "");
  makeLeaf(p, t.id, 1);
  const leaf = indexTree(p).byId.get(t.id).task;
  assert.equal(leaf.days, 1.1);
  assert.equal(leaf.baseline, t.baseline);
});

function planTask(values) {
  const { projects } = sample();
  const p = projects[0];
  const task = p.features[0].tasks[0];
  Object.assign(task, values);
  return { p, task };
}

test("小数和半天拆分逐日守恒，跨周末、补班和停工日延续原曲线", () => {
  const cal = { "2027-01-09": true, "2027-01-11": false };
  for (const [days, rate, profile, cut, start] of [
    [1, 1, undefined, 0.5, "2027-01-08"],
    [1.23, 0.33, [0.17, null, 0, 0.28], 0.5, "2027-01-12"],
    [1.23, 0.33, [0.17, null, 0, 0.28], 0.73, "2027-01-13"],
    [2.71, 0.29, [0, 0.5], 1.37, "2027-01-15"],
  ]) {
    const { p, task } = planTask({ days, rate, profile, start: "2027-01-08" });
    const before = schedule(task, cal);
    const { tasks } = splitEffort(p, task.id, ["first", "second"], cut, cal);
    assert.equal(tasks[1].start, start);
    const daily = new Map();
    for (const t of tasks) {
      for (const { day, load } of schedule(t, cal).timeline)
        daily.set(day, (daily.get(day) ?? 0) + Math.round(load * 100));
    }
    assert.deepEqual(
      [...daily],
      before.timeline.map((s) => [s.day, Math.round(s.load * 100)]),
    );
  }
});

test("未排期拆分保持空日期和余量，非法输入不改草稿", () => {
  const { p, task } = planTask({
    days: 1.2,
    start: "",
    owner: "",
    rate: 0.6,
    profile: [0, 0.75],
  });
  const old = structuredClone(p);
  for (const cut of [NaN, Infinity, 0, 0.009, 0.501, 1.191, 1.2]) {
    assert.throws(() => splitEffort(p, task.id, ["one", "two"], cut, {}));
    assert.deepEqual(p, old);
  }
  for (const ids of [
    ["", "two"],
    ["one", "one"],
    ["a", "two"],
    ["one", "a"],
    ["one", p.marks[0].id],
  ]) {
    assert.throws(() => splitEffort(p, task.id, ids, 0.5, {}));
    assert.deepEqual(p, old);
  }
  const { tasks } = splitEffort(p, task.id, ["one", "two"], 0.5, {});
  assert.deepEqual(
    tasks.map((t) => [t.days, t.start, t.owner, t.profile]),
    [
      [0.5, "", "", [0, 0.75]],
      [0.7, "", "", [0.25]],
    ],
  );
});

test("拖动到同级之后与根，祖先命中时折叠和叶子筛选仍生效", () => {
  const { p } = planTask({});
  const tree = indexTree(p);
  const { parentId, beforeId } = destination(tree, "at0", "at1", "after");
  moveNode(p, "at0", parentId, beforeId);
  assert.deepEqual(
    indexTree(p)
      .byId.get("a")
      .children.slice(0, 2)
      .map((n) => n.id),
    ["at1", "at0"],
  );
  const filtered = (fold) =>
    outline(
      indexTree(p),
      fold,
      (n) => n.id === "a",
      (t) => t.id === "at1",
      false,
    ).map((n) => n.id);
  assert.deepEqual(filtered([]), ["a", "at1"]);
  assert.deepEqual(filtered(["a"]), ["a"]);
  assert.deepEqual(destination(indexTree(p), "at0", "", "inside"), {
    parentId: "",
    beforeId: undefined,
  });
  assert.throws(() => destination(indexTree(p), "a", "at1", "inside"));
});

test("拆分标题保留完整的表情、组合字符和后缀，父项原名不变", () => {
  for (const emoji of ["🚀", "👩‍💻", "e\u0301"]) {
    const prefix = "测".repeat(74);
    const name = prefix + emoji + "联调";
    const project = sample().projects[0];
    const task = project.features[0].tasks[0];
    task.name = name;
    const result = splitEffort(project, task.id, ["x1", "x2"], 1, {});
    assert.equal(result.name, name);
    for (const [i, child] of result.tasks.entries()) {
      assert.ok(child.name.isWellFormed());
      assert.ok(child.name.length <= 80);
      assert.equal(child.name, prefix + " · " + (i + 1));
    }
  }
});
