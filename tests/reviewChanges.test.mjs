import test from "node:test";
import assert from "node:assert/strict";
import { reviewProject } from "../src/domain/retrospective.ts";
import {
  reviewChanges,
  planPeriods,
  byMember,
} from "../src/domain/reviewChanges.ts";
import { splitEffort } from "../src/domain/treeActions.ts";
import { splitNode } from "../src/domain/tree.ts";
import { deriveBaseline } from "../src/domain/baselines.ts";

const people = [
  { id: "a", name: "林晓" },
  { id: "b", name: "林晓" },
];
const task = (id, days, owner = "a", start = "2027-01-04") => ({
  id,
  name: id,
  owner,
  start,
  rate: 1,
  days,
});
function plan(tasks, cost = 0, calendar = {}) {
  return {
    people,
    calendar,
    projects: [
      {
        id: "p",
        name: "研发",
        features: [],
        phases: [],
        marks: [],
        from: "2027-01-01",
        to: "2027-03-31",
        rootTasks: tasks,
        overheads: cost
          ? [
              {
                id: "o",
                mode: "fixed",
                scope: "project",
                owner: "a",
                name: "支持",
                days: cost,
              },
            ]
          : [],
      },
    ],
  };
}
function compare(old, now) {
  return reviewChanges(
    reviewProject(now, "p", [], old),
    old.people,
    now.people,
  );
}
test("旧计划唯一子项的交付字段换序后沿用基线，复盘不虚增一笔新增和移出", () => {
  const delivery = {
    repair: 0.2,
    testDays: 2,
    unit: "work",
    strategy: "custom",
    profile: [0.12, 0.08],
  };
  const old = plan([
    {
      ...task("original", 1),
      delivery: Object.fromEntries(Object.entries(delivery).reverse()),
    },
  ]);
  const now = structuredClone(old);
  const project = now.projects[0];
  const group = splitNode(project, "original", "child");
  const child = group.tasks[0];
  delete group.lineage;
  delete child.lineage;
  delete child.splitFrom;
  const baseline = () => deriveBaseline(old, project, 2).nodes.child;
  const inherited = {
    relation: "inherited",
    source: "original",
    release: "2027-01-04",
    due: "2027-01-06",
  };
  assert.deepEqual(baseline(), inherited);
  project.name += "改名";
  child.delivery = delivery;
  assert.deepEqual(baseline(), inherited);
  const changes = compare(old, now);
  assert.deepEqual(changes.drivers, {
    added: 0,
    removed: 0,
    revised: 0,
    overhead: 0,
  });
  assert.deepEqual(
    changes.features.map((f) => f.kind),
    ["inherited"],
  );
  for (const delta of [
    { profile: [0.08, 0.12] },
    { testDays: 3 },
    { unit: "calendar" },
  ]) {
    child.delivery = { ...delivery, ...delta };
    assert.deepEqual(baseline(), {
      relation: "added",
      source: "",
      release: "",
      due: "",
    });
    assert.equal(compare(old, now).drivers.added, 1);
  }
});
test("复盘总人力按项目预算汇总，新增、移出、原项调整、公共投入分开，未排期计入全周期", () => {
  const old = plan([task("保留", 10), task("移出", 5)], 6.75);
  const now = plan([task("保留", 20), task("新增", 15, "", "")], 8.5);
  now.projects.push({ ...plan([task("外项目", 99)]).projects[0], id: "q" });
  const c = compare(old, now);
  assert.deepEqual(c.total, {
    base: 21.75,
    current: 43.5,
    delta: 21.75,
    percent: 100,
  });
  assert.deepEqual(c.drivers, {
    added: 15,
    removed: -5,
    revised: 10,
    overhead: 1.75,
  });
  assert.deepEqual(
    c.features.map((f) => f.delta),
    [15, 10, -5],
  );
  assert.equal(c.features[0].kind, "added");
  assert.equal(c.features[2].kind, "removed");
  assert.equal(c.overheads.length, 1);
  const periods = planPeriods(c, "month");
  assert.equal(
    periods.reduce((sum, p) => sum + p.current, 0),
    28.5,
  );
  assert.equal(byMember(c).find((p) => !p.id).current, 15);
  assert.equal(byMember(c, "undated")[0].current, 15);
});
test("复盘按两个版本自己的日历分月，保留空月份和超周期投入，跨季不重复", () => {
  const old = plan([task("a", 1.25, "a", "2027-03-31")]);
  const now = plan([task("a", 1.25, "a", "2027-03-31")], 0, {
    "2027-03-31": false,
  });
  const c = compare(old, now);
  assert.deepEqual(
    planPeriods(c, "month").map(({ key, base, current }) => [
      key,
      base,
      current,
    ]),
    [
      ["2027-01", 0, 0],
      ["2027-02", 0, 0],
      ["2027-03", 1, 0],
      ["2027-04", 0.25, 1.25],
    ],
  );
  assert.deepEqual(
    planPeriods(c, "quarter").map((p) => p.delta),
    [-1, 1],
  );
  assert.equal(c.total.delta, 0);
  assert.ok(c.features[0].rescheduled);
  assert.equal(byMember(c, "2027-Q2")[0].delta, 1);
  assert.equal(byMember(c, "2027-02").length, 0);
});
test("复盘同名成员换人、等量交换、同名任务、人员改名按编号识别", () => {
  const old = plan([task("x", 1), task("y", 1, "b"), task("z", 2, "c")]);
  old.people = [...people, { id: "c", name: "旧名" }];
  old.projects[0].rootTasks[0].name = old.projects[0].rootTasks[1].name =
    "开发";
  const now = structuredClone(old);
  now.people[2].name = "新名";
  now.projects[0].rootTasks[0].owner = "b";
  now.projects[0].rootTasks[1].owner = "a";
  const c = compare(old, now);
  assert.equal(c.features.filter((f) => f.ownerChanged).length, 2);
  assert.equal(c.features.filter((f) => f.changed).length, 2);
  assert.match(c.features[0].after[0].path, /开发 · 编号 [xy]/);
  const rows = byMember(c);
  assert.equal(rows.filter((r) => r.changed).length, 2);
  assert.ok(rows.every((r) => r.delta === 0));
  assert.match(rows.find((r) => r.id === "a").name, /林晓 · 编号 a/);
  assert.equal(rows.find((r) => r.id === "c").name, "新名");
});
test("复盘跨月、跨季或转为未排期，保留同一成员的两版姓名，只统计所选时段投入", () => {
  const old = plan([task("联调", 1), task("回归", 0.5)]);
  old.people = [{ id: "a", name: "原负责人" }];
  const now = plan([
    task("联调", 2, "a", "2027-04-01"),
    task("回归", 0.5, "a", ""),
  ]);
  now.people = [{ id: "a", name: "新负责人" }];
  const changes = compare(old, now);
  for (const [key, base, current, count] of [
    ["", 1.5, 2.5, 2],
    ["2027-01", 1.5, 0, 2],
    ["2027-04", 0, 2, 1],
    ["2027-Q1", 1.5, 0, 2],
    ["2027-Q2", 0, 2, 1],
    ["undated", 0, 0.5, 1],
  ]) {
    const rows = byMember(changes, key);
    assert.equal(rows.length, 1);
    const [person] = rows;
    assert.deepEqual(
      [person.id, person.prior, person.name],
      ["a", "原负责人", "新负责人"],
      key,
    );
    assert.deepEqual(
      [person.base, person.current, person.works.length],
      [base, current, count],
      key,
    );
  }
  assert.deepEqual(byMember(changes, "2027-02"), []);
  assert.ok(changes.features.every((f) => !f.ownerChanged));
});
test("复盘同名交接不合并成员，原负责人移出后仍可按基线姓名核对", () => {
  const old = plan([task("验收", 1)]);
  old.people = [people[0]];
  const now = plan([task("验收", 1, "b", "2027-02-01")]);
  now.people = [people[1]];
  const changes = compare(old, now);
  const [out] = byMember(changes, "2027-01");
  const [incoming] = byMember(changes, "2027-02");
  assert.deepEqual([out.id, out.name, out.delta], ["a", "林晓 · 编号 a", -1]);
  assert.deepEqual(
    [incoming.id, incoming.name, incoming.prior, incoming.delta],
    ["b", "林晓 · 编号 b", "", 1],
  );
});
test("成员明细按人和时段核对实际路径，改名交接后新负责人只显示当前特性", () => {
  const old = plan([{ ...task("api", 1), name: "旧联调" }]);
  const now = plan([{ ...task("api", 2, "b", "2027-02-01"), name: "新联调" }]);
  const c = compare(old, now);
  const [jan] = byMember(c, "2027-01")[0].works;
  assert.equal(jan.before.path, "研发 / 旧联调");
  assert.deepEqual(jan.after, []);
  const [feb] = byMember(c, "2027-02")[0].works;
  assert.equal(feb.before, undefined);
  assert.deepEqual(feb.after, [{ id: "api", path: "研发 / 新联调", days: 2 }]);
  now.projects[0].rootTasks[0].owner = "a";
  const [both] = byMember(compare(old, now), "2027-Q1")[0].works;
  assert.equal(both.before.path, "研发 / 旧联调");
  assert.deepEqual(both.after, feb.after);
});
test("拆分按原承诺汇总，只列本人本期涉及的子项和对应人日", () => {
  const old = plan([task("联调", 5, "a", "2027-01-28")]);
  const now = structuredClone(old);
  const project = now.projects[0];
  splitEffort(project, "联调", ["c", "d"], 1, {});
  splitEffort(project, "d", ["e", "f"], 2, {});
  project.features.flatMap((f) => f.tasks).find((t) => t.id === "f").owner =
    "b";
  const changes = compare(old, now);
  const detail = (month, id) =>
    byMember(changes, month).find((p) => p.id === id).works[0];
  const parts = (row) => row.after.map((item) => [item.id, item.days]);
  const jan = detail("2027-01", "a");
  assert.deepEqual([jan.base, jan.current, jan.before.days], [2, 2, 2]);
  assert.deepEqual(parts(jan), [
    ["c", 1],
    ["e", 1],
  ]);
  assert.deepEqual(parts(detail("2027-02", "a")), [["e", 1]]);
  const other = detail("2027-02", "b");
  assert.equal(other.before, undefined);
  assert.deepEqual(parts(other), [["f", 2]]);
});
test("连续拆分按同一原承诺核对，预算只算一次，改派后的成员贡献可追溯", () => {
  const old = plan([task("a", 5)]);
  const now = structuredClone(old);
  splitEffort(now.projects[0], "a", ["c", "d"], 2, {});
  now.projects[0].features[0].tasks[1].owner = "b";
  const c = compare(old, now);
  assert.equal(c.features.length, 1);
  const f = c.features[0];
  assert.equal(f.after.length, 2);
  assert.equal(f.kind, "split");
  assert.equal(f.base, 5);
  assert.equal(f.current, 5);
  assert.equal(f.ownerChanged, true);
  assert.deepEqual(c.drivers, {
    added: 0,
    removed: 0,
    revised: 0,
    overhead: 0,
  });
  const rows = byMember(c);
  assert.equal(rows.find((r) => r.id === "a").delta, -3);
  assert.equal(rows.find((r) => r.id === "b").delta, 3);
});
test("无基线不虚报新增，零基线不除零，微小变化与待估算保留原口径", () => {
  const now = plan([
    task("a", 0.01),
    { ...task("b", 0, "", ""), mode: "unknown" },
  ]);
  assert.equal(reviewChanges(reviewProject(now, "p", []), [], people), null);
  const c = compare(plan([]), now);
  assert.equal(c.total.percent, null);
  assert.equal(c.total.delta, 0.01);
  assert.equal(c.features.length, 2);
  assert.equal(
    c.features.find((f) => f.after[0].id === "b").after[0].unknown,
    true,
  );
  assert.equal(byMember(c).length, 1);
});

test("复盘列出总量、首尾日期均不变的每日投入变化和首个差异日期", () => {
  const before = plan([{ ...task("a", 2), profile: [0.75, 0.75] }]);
  const now = plan([{ ...task("a", 2), profile: [0.75, 0.5] }]);
  const c = compare(before, now);
  assert.ok(c.features[0].changed);
  assert.ok(!c.features[0].rescheduled);
  assert.deepEqual(c.features[0].firstLoadChange, {
    day: "2027-01-05",
    base: 0.75,
    current: 0.5,
  });
  assert.equal(c.total.delta, 0);
});

test("顶层特性按各版树计算人月，跨组移动影响两组但不算新增或移出", () => {
  const old = plan([], 1);
  old.projects[0].features = [
    { id: "f", name: "车控", tasks: [] },
    {
      id: "ff",
      name: "车控",
      parentId: "f",
      tasks: [task("a", 2), task("b", 1)],
    },
    { id: "h", name: "网关", tasks: [task("c", 1)] },
  ];
  const now = structuredClone(old);
  now.projects[0].features[2].tasks.push(
    now.projects[0].features[1].tasks.pop(),
  );
  const c = compare(old, now);
  assert.deepEqual(
    c.roots.map((r) => [r.id, r.base, r.current]),
    [
      ["f", 3, 2],
      ["h", 1, 2],
    ],
  );
  assert.equal(c.features.filter((r) => r.moved).length, 1);
  assert.equal(c.total.delta, 0);
  assert.equal(c.drivers.added, 0);
  assert.equal(c.drivers.removed, 0);
});

test("复盘按完整上级编号链识别同名特性之间的整组转移，并标明来源和去向", () => {
  for (const nested of [false, true]) {
    const old = plan([]);
    const parentId = nested ? "root" : "";
    old.projects[0].features = [
      { id: "left", name: "平台", parentId, tasks: [] },
      { id: "right", name: "平台", parentId, tasks: [] },
      { id: "g", name: "接口", parentId: "left", tasks: [task("联调", 1)] },
      ...(nested ? [{ id: "root", name: "基础能力", tasks: [] }] : []),
    ];
    const now = structuredClone(old);
    now.projects[0].features[2].parentId = "right";
    const c = compare(old, now);
    assert.equal(c.features.length, 1);
    const [row] = c.features;
    assert.ok(row.changed && row.moved);
    assert.equal(row.kind, "same");
    assert.match(row.before.parent, /平台 · 编号 left \/ 接口$/);
    assert.match(row.after[0].parent, /平台 · 编号 right \/ 接口$/);
    const [work] = byMember(c, "2027-01")[0].works;
    assert.match(work.before.path, /平台 · 编号 left \/ 接口 \/ 联调$/);
    assert.match(work.after[0].path, /平台 · 编号 right \/ 接口 \/ 联调$/);
    assert.equal(c.total.delta, 0);
    assert.ok(Object.values(c.drivers).every((v) => v === 0));
    assert.deepEqual(
      c.roots.map((r) => r.delta),
      nested ? [0] : [-1, 1],
    );
    now.projects[0].features[2].parentId = "left";
    now.projects[0].name = "研发二期";
    now.projects[0].features.reverse();
    assert.equal(compare(old, now).features[0].changed, false);
  }
});
