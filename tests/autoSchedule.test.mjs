import test from "node:test";
import assert from "node:assert/strict";
import {
  planUnassigned,
  proposeDate,
  scheduledUnassignedTasks,
} from "../src/domain/autoSchedule.ts";
import { analyze, containers, schedule } from "../src/domain/plan.ts";
import { groupRisks } from "../src/domain/dependencies.ts";
import { sample } from "../src/domain/sample.ts";
import { protectionError } from "../src/domain/protection.ts";

const d = (n) => "2027-01-" + String(n).padStart(2, "0");
const options = { today: d(1), from: d(4) };
const task = (id, extra = {}) => ({
  id,
  name: id,
  start: "",
  owner: "",
  rate: 1,
  days: 1,
  ...extra,
});
const edge = (id, type = "FS", lag = 0) => ({ id, type, lag });
function setup(...tasks) {
  const p = {
    id: "p",
    name: "项目甲",
    from: d(4),
    to: d(29),
    features: [],
    marks: [],
    phases: [],
    rootTasks: tasks,
  };
  const q = { ...p, id: "q", name: "项目乙", rootTasks: [] };
  const data = { projects: [p, q], people: [], calendar: {} };
  return { p, q, data };
}
function apply(data, rows) {
  const next = structuredClone(data);
  const items = new Map(
    containers(next.projects[0]).flatMap((f) => f.tasks.map((t) => [t.id, t])),
  );
  for (const row of rows) {
    if (row.blocked) {
      assert.equal(row.start, "");
      assert.equal(row.end, "");
      continue;
    }
    const t = items.get(row.id);
    t.start = row.start;
    const published = schedule(t, next.calendar);
    assert.equal(t.owner, "");
    assert.equal(published.end, row.end);
    assert.equal(published.release, row.release ?? "");
  }
  const risks = groupRisks(next);
  for (const row of rows)
    if (!row.blocked)
      assert.deepEqual(risks.get(row.id).violations, [], row.name);
  assert.equal(protectionError(data, next), undefined);
  assert.equal(analyze(next).cells.size, 0);
}
test("自动排期按前置次序串联本轮结果，继承汇总、跨项目阶段并保留原计划", () => {
  const { p, q, data } = setup(
    task("交付", { predecessors: [edge("验收组")] }),
    task("先行", { days: 2 }),
    task("已有", { start: d(5) }),
    task("有人", { owner: "dev" }),
    task("等待", { mode: "wait", waitDays: 2, waitUnit: "work", days: 0 }),
    task("事件", { mode: "event", days: 0 }),
  );
  q.phases = [
    { id: "stage", name: "方案", date: d(4) },
    { id: "next", name: "研发", date: d(7) },
  ];
  p.features = [
    {
      id: "验收组",
      name: "验收",
      color: 0,
      tasks: [],
      predecessors: [edge("stage"), edge("先行")],
    },
    {
      id: "子组",
      name: "子组",
      parentId: "验收组",
      color: 0,
      tasks: [task("甲"), task("乙", { days: 2 })],
    },
  ];
  data.calendar[d(7)] = false;
  data.calendar[d(9)] = true;
  const original = structuredClone(data);
  const rows = planUnassigned(data, p, options);
  assert.deepEqual(
    rows.map((r) => [r.id, r.start, r.end]),
    [
      ["先行", d(4), d(5)],
      ["甲", d(8), d(8)],
      ["乙", d(8), d(9)],
      ["交付", d(11), d(11)],
    ],
  );
  assert.match(rows[1].reason, /方案/);
  assert.match(rows[3].reason, /验收/);
  assert.deepEqual(data, original);
  apply(data, rows);
});
test("四类依赖及额外等待按首次正投入与实际完成取值，保留前导暂停", () => {
  for (const [type, start] of [
    ["FS", 13],
    ["SS", 7],
    ["FF", 11],
    ["SF", 6],
  ]) {
    const target = task("后项", {
      days: 2,
      profile: [0, 1],
      predecessors: [edge("前项", type, 1)],
    });
    const { p, data } = setup(
      target,
      task("前项", { start: d(7), days: 2, actual: d(12) }),
    );
    const row = proposeDate(data, p, target, options);
    assert.equal(row.start, d(start), type + " " + JSON.stringify(row));
    apply(data, [row]);
  }
});
test("草稿可新建、换父级并重算既有日期，阻止未保存的循环依赖", () => {
  const a = task("甲", { start: d(6) }),
    b = task("乙", { start: d(9) });
  const { p, data } = setup(a, b);
  p.features = [
    {
      id: "branch",
      name: "上级",
      color: 0,
      tasks: [],
      predecessors: [edge("甲")],
    },
  ];
  const draft = { ...options, parent: "branch" };
  assert.equal(proposeDate(data, p, task("新增"), draft).start, d(7));
  assert.equal(proposeDate(data, p, b, draft).start, d(7));
  assert.equal(
    proposeDate(data, p, { ...b, predecessors: [edge("甲", "FS", 2)] }, options)
      .start,
    d(11),
  );
  assert.match(proposeDate(data, p, a, draft).blocked, /上下级/);
  a.predecessors = [edge("乙")];
  assert.match(
    proposeDate(data, p, { ...b, predecessors: [edge("甲")] }, options).blocked,
    /循环/,
  );
  assert.match(
    proposeDate(data, p, a, { ...options, parent: "已删" }).blocked,
    /上级/,
  );
  assert.equal(b.start, d(9));
});
test("未排齐的外部前置、空分支、未知工作量会阻塞本链，独立项仍可生成", () => {
  const { p, q, data } = setup(
    task("后项", { predecessors: [edge("外部")] }),
    task("末项", { predecessors: [edge("后项")] }),
    task("未估", { mode: "unknown", days: 0 }),
    task("独立"),
    task("空依赖", { predecessors: [edge("空")] }),
  );
  q.features = [
    {
      id: "外部",
      name: "外部依赖",
      color: 0,
      tasks: [task("已排", { start: d(5) }), task("未排")],
    },
    {
      id: "空",
      name: "包含空分支",
      color: 0,
      tasks: [task("部分", { start: d(5) })],
    },
    { id: "空子", name: "空子", parentId: "空", color: 0, tasks: [] },
  ];
  const rows = planUnassigned(data, p, options);
  assert.equal(rows.length, 5);
  const blocked = (id) => rows.find((r) => r.id === id).blocked;
  assert.match(blocked("后项"), /外部依赖/);
  assert.match(blocked("末项"), /后项/);
  assert.match(blocked("未估"), /估算/);
  assert.match(blocked("空依赖"), /包含空分支/);
  assert.equal(rows.find((r) => r.id === "独立").start, d(4));
  apply(data, rows);
});
test("同名的前置项按路径和编号说明开工日、缺失日期与原排期冲突", () => {
  const item = task("验收", { predecessors: [edge("b"), edge("c")] });
  const b = task("b", { name: "开发", owner: "甲", start: d(4) });
  const c = task("c", { name: "开发", owner: "乙", start: d(7) });
  const { p, data } = setup(item, b, c);
  const dates = () => proposeDate(data, p, item, options);
  const label = "项目甲 / 开发 · 编号 c";
  assert.equal(dates().start, d(8));
  assert.ok(dates().reason.includes(label), dates().reason);
  c.start = "";
  assert.ok(dates().blocked.includes(label), dates().blocked);
  c.start = d(7);
  item.start = d(5);
  data.people = [{ id: "甲", name: "甲", windows: [], rate: 1 }];
  const [fixed] = planUnassigned(data, p, {
    ...options,
    ids: [item.id],
    members: ["甲"],
  });
  assert.ok(fixed.blocked.includes(label), fixed.blocked);
});

test("自动排期对重复继承的里程碑只提示一次，同名同日附编号", () => {
  const { p, data } = setup();
  p.marks = ["mb", "mc"].map((id) => ({ id, name: "上线", date: d(4) }));
  const item = task("联调", { days: 3, milestoneId: "mb" });
  const feature = { id: "f", name: "交付", tasks: [item], milestoneId: "mb" };
  p.features = [feature];
  const warnings = () => planUnassigned(data, p, options)[0].warnings;
  assert.deepEqual(warnings(), ["晚于里程碑「上线（mb）」2027-01-04"]);
  feature.milestoneId = "mc";
  assert.deepEqual(warnings(), [
    "晚于里程碑「上线（mb）」2027-01-04",
    "晚于里程碑「上线（mc）」2027-01-04",
  ]);
});
test("双阶段交付沿用开发和修复曲线，区分开发准出与完整交付，列出超期风险", () => {
  const { p, data } = setup(
    task("开发", {
      days: 3,
      profile: [1, 0, 1],
      delivery: { repair: 1, testDays: 3, unit: "calendar", strategy: "after" },
    }),
    task("开始验收", { predecessors: [{ ...edge("开发"), gate: "release" }] }),
    task("全量交付", { predecessors: [edge("开发")], milestoneId: "m" }),
  );
  p.marks = [{ id: "m", name: "发布", date: d(8) }];
  p.to = d(11);
  const rows = planUnassigned(data, p, options);
  assert.equal(rows[0].release, d(6));
  assert.equal(rows[0].end, d(11));
  assert.equal(rows[1].start, d(7));
  assert.equal(rows[2].start, d(12));
  assert.match(rows[2].warnings.join(), /发布/);
  assert.match(rows[2].warnings.join(), /项目/);
  apply(data, rows);
});
test("完成下限遇双阶段自然日验收，选满足限制的最早可行起点", () => {
  const { p, data } = setup(
    task("工作", {
      days: 1,
      delivery: { repair: 0, testDays: 2, unit: "calendar", strategy: "after" },
      predecessors: [edge("周日", "FF")],
    }),
    task("周日", { mode: "event", days: 0, start: d(10) }),
  );
  const rows = planUnassigned(data, p, options);
  assert.equal(rows[0].start, d(8));
  assert.equal(rows[0].end, d(10));
  apply(data, rows);
});
test("起算日、今天、项目开始日和冻结截止日共同生效，保护旧排期", () => {
  const { p, data } = setup(
    task("自动"),
    task("冻结", { start: d(6) }),
    task("锁定", { locked: true }),
    task("已交付", { actual: d(5) }),
    task("准出", {
      delivery: {
        testDays: 1,
        unit: "work",
        strategy: "after",
        repair: 0,
        actual: d(5),
      },
    }),
  );
  const [t, frozen, locked, done, released] = p.rootTasks;
  assert.equal(
    proposeDate(data, p, t, { from: d(1), today: d(1) }).start,
    d(4),
  );
  assert.equal(
    proposeDate(data, p, t, { from: d(7), today: d(4) }).start,
    d(7),
  );
  assert.equal(
    proposeDate(data, p, t, { from: d(4), today: d(8) }).start,
    d(8),
  );
  p.freezeUntil = d(8);
  assert.equal(proposeDate(data, p, t, options).start, d(11));
  for (const [draft, pattern] of [
    [{ ...frozen, start: "" }, /冻结/],
    [{ ...locked, locked: false }, /锁定/],
    [{ ...done, actual: undefined }, /完成/],
    [{ ...released, delivery: undefined }, /准出/],
  ])
    assert.match(proposeDate(data, p, draft, options).blocked, pattern);
  apply(data, planUnassigned(data, p, options));
});
test("无效日期、越界、不可计算曲线和循环依赖均不返回半份排期", () => {
  const { p, data } = setup(
    task("A", { days: 2 }),
    task("B", { predecessors: [edge("A")] }),
  );
  const [a] = p.rootTasks;
  for (const from of ["", "2027-02-29", "2099-12-31"]) {
    for (const row of planUnassigned(data, p, { ...options, from })) {
      assert.ok(row.blocked);
      assert.equal(row.start, "");
    }
  }
  assert.match(
    proposeDate(data, p, { ...a, days: 0 }, options).blocked,
    /工作量/,
  );
  a.predecessors = [edge("B")];
  assert.ok(
    planUnassigned(data, p, options).every((r) => r.blocked.includes("循环")),
  );
});
test("同一快照的项目副本仍按编号识别，所选起算日晚于前置时说明有效下限", () => {
  const { p, data } = setup(
    task("前置", { start: d(4) }),
    task("后项", { predecessors: [edge("前置")] }),
  );
  const [row] = planUnassigned(data, structuredClone(p), {
    ...options,
    from: d(8),
  });
  assert.equal(row.start, d(8));
  assert.match(row.reason, /前置/);
  assert.match(row.reason, /2027-01-08/);
});
test("双阶段与暂停曲线同时受开工和交付限制时，最早可行结果与逐日验算一致", () => {
  const { p, data } = setup(
    task("研发", {
      days: 2.5,
      profile: [0, 0.5, null],
      delivery: { repair: 1, testDays: 3, unit: "calendar", strategy: "after" },
      predecessors: [edge("开工", "SS"), edge("交付", "FF")],
    }),
    task("开工", { start: d(11) }),
    task("交付", { start: d(20) }),
  );
  data.calendar[d(18)] = false;
  const t = p.rootTasks[0];
  const [row] = planUnassigned(data, p, options);
  const plans = Array.from({ length: 17 }, (_, i) =>
    schedule({ ...t, start: d(i + 4) }, data.calendar),
  );
  const earliest = plans.find(
    (plan) => plan.slots[0].day >= d(11) && plan.end >= d(20),
  );
  assert.equal(row.start, earliest.start);
  assert.equal(row.end, earliest.end);
  assert.equal(row.release, earliest.release);
  apply(data, [row]);
});
test("自然日验收跨休息日时，前一锚点超 3600 工作日不阻断后续可行锚点", () => {
  const data = sample(),
    p = data.projects[0];
  const t = p.features[3].tasks[1];
  Object.assign(t, {
    days: 1800,
    rate: 0.5,
    delivery: { repair: 0, testDays: 1, unit: "calendar", strategy: "after" },
  });
  const opts = { today: "2026-12-28", from: "2026-12-28" };
  assert.equal(schedule({ ...t, start: d(4) }, data.calendar).end, "");
  const first = proposeDate(data, p, t, opts);
  assert.equal(first.start, d(7));
  assert.equal(first.release, "2040-11-09");
  assert.equal(first.end, "2040-11-10");
  p.rootTasks = [task("下限", { mode: "event", days: 0, start: "2040-11-11" })];
  t.predecessors = [edge("下限", "FF")];
  const next = planUnassigned(data, p, opts).find((r) => r.id === t.id);
  assert.equal(next.start, d(14));
  assert.equal(next.end, "2040-11-17");
  assert.equal(
    schedule({ ...t, start: next.start }, data.calendar).timeline.length,
    3600,
  );
});
test("接近工期上限时，串行修复独占尾段，平行和自定义修复与验收共用尾段", () => {
  const { p, data } = setup();
  for (const strategy of ["after", "parallel", "custom"]) {
    const t = task("修复", {
      days: 1800,
      rate: 0.5,
      delivery: {
        repair: 0.5,
        testDays: 2,
        unit: "calendar",
        strategy,
        ...(strategy === "custom" ? { profile: [0.5] } : {}),
      },
    });
    const starts = [4, 5, 6, 7, 8, 11, 12];
    const first = starts
      .map((day) => schedule({ ...t, start: d(day) }, data.calendar))
      .find((plan) => plan.end);
    assert.ok(first);
    const actual = proposeDate(data, p, t, options);
    assert.equal(actual.start, first.start, strategy);
    assert.equal(actual.end, first.end, strategy);
  }
});

test("批量排期只处理勾选项，优先处理当前无前置阻塞的最高优先级执行项", () => {
  const { p, data } = setup(
    task("甲"),
    task("乙"),
    task("丙", { predecessors: [edge("甲")] }),
    task("丁"),
  );
  const pick = (ids) =>
    planUnassigned(data, p, { ...options, ids, members: [] });
  assert.deepEqual(pick([]), []);
  assert.deepEqual(
    pick(["乙", "甲", "乙"]).map((r) => r.id),
    ["乙", "甲"],
  );
  const rows = pick(["丙", "甲", "丁", "乙"]);
  assert.deepEqual(
    rows.map((r) => r.id),
    ["甲", "丙", "丁", "乙"],
  );
  assert.equal(rows[1].start, d(5));
  assert.equal(rows[2].start, d(4));
  assert.match(pick(["丙"])[0].blocked, /甲/);
  apply(data, rows);
});

test("勾选顺序决定成员余量分配，未选人不占用人力，未知成员不能自动回退", () => {
  const { p, data } = setup(
    task("甲"),
    task("乙", { days: 2 }),
    task("丙", { predecessors: [edge("乙")] }),
  );
  data.people = ["dev", "other"].map((id) => ({
    id,
    name: id,
    role: "",
    color: 0,
    windows: [],
    rate: 1,
  }));
  const original = structuredClone(data);
  const ids = ["乙", "丙", "甲"];
  const rows = planUnassigned(data, p, { ...options, ids, members: ["dev"] });
  assert.deepEqual(
    rows.map((r) => [r.id, r.owner, r.start, r.end]),
    [
      ["乙", "dev", d(4), d(5)],
      ["丙", "dev", d(6), d(6)],
      ["甲", "dev", d(7), d(7)],
    ],
  );
  const missing = planUnassigned(data, p, {
    ...options,
    ids,
    members: ["gone"],
  });
  assert.ok(missing.length === 3 && missing.every((r) => r.blocked));
  assert.deepEqual(data, original);
});

test("补选仅建议本项目缺失的直接前置，不自动改动选择或扩展到其他项目", () => {
  const { p, q, data } = setup(
    task("后项", { predecessors: [edge("前置组")] }),
    task("外部", { predecessors: [edge("外部任务")] }),
  );
  p.features = [
    {
      id: "前置组",
      name: "前置",
      color: 0,
      tasks: [
        task("预研"),
        task("设计"),
        task("锁定", { locked: true }),
        task("已有", { start: d(5) }),
      ],
    },
  ];
  q.rootTasks = [task("外部任务")];
  const rows = planUnassigned(data, p, {
    ...options,
    ids: ["后项", "外部", "设计"],
  });
  assert.deepEqual(rows.find((r) => r.id === "后项").missingIds, ["预研"]);
  assert.equal(rows.find((r) => r.id === "外部").missingIds, undefined);
  assert.equal(rows.length, 3);
});

const worker = (id, extra = {}) => ({
  id,
  name: id,
  role: "开发",
  color: 0,
  windows: [],
  rate: 1,
  ...extra,
});

test("仅显式勾选已有排期才补指派，保留休息日起始锚点、暂停与原曲线", () => {
  const scheduled = task("待指派", {
    start: d(2),
    days: 1.25,
    profile: [0, 0.75, 0.5],
  });
  const { p, data } = setup(
    scheduled,
    task("未排"),
    task("已有负责人", { start: d(4), owner: "甲" }),
    task("已完成", { start: d(4), actual: d(4) }),
    task("事件", { start: d(4), mode: "event", days: 0 }),
  );
  data.people = [worker("甲")];
  const before = structuredClone(data);
  const pick = (ids, members = ["甲"]) =>
    planUnassigned(data, p, { ...options, ids, members, from: d(20) });
  assert.deepEqual(
    pick(undefined).map((t) => t.id),
    ["未排"],
  );
  assert.deepEqual(
    pick(["未排"]).map((t) => t.id),
    ["未排"],
  );
  const [r] = pick(["待指派"]);
  assert.equal(r.owner, "甲");
  assert.equal(r.start, d(2));
  assert.equal(r.end, d(6));
  assert.equal(r.fixed, true);
  assert.deepEqual(r.profile, scheduled.profile);
  assert.match(r.reason, /原排期/);
  assert.match(pick(["待指派"], [])[0].blocked, /候选成员/);
  assert.deepEqual(data, before);
  assert.deepEqual(
    scheduledUnassignedTasks(p).map((t) => t.id),
    ["待指派"],
  );
});

test("现有档期逐日检查技能及全组占用，双阶段修复日不足不可延期或改曲线", () => {
  const item = task("双阶段", {
    start: d(4),
    days: 2,
    skills: [{ name: "Go", level: 3 }],
    delivery: { testDays: 1, unit: "work", strategy: "after", repair: 1 },
  });
  const { p, q, data } = setup(item, task("独立"));
  const skilled = { skills: [{ name: "go", level: 4 }] };
  data.people = [worker("甲", skilled), worker("乙"), worker("丙", skilled)];
  q.rootTasks = [task("跨项目", { owner: "甲", start: d(6), days: 0.01 })];
  const pick = (members) =>
    planUnassigned(data, p, { ...options, ids: ["双阶段", "独立"], members });
  assert.match(pick(["乙"])[0].blocked, /技能/);
  const failed = pick(["甲"]);
  assert.match(failed[0].blocked, /2027-01-06/);
  assert.equal(failed[0].owner, undefined);
  assert.equal(failed[1].start, d(4));
  const [assigned, independent] = pick(["甲", "乙", "丙"]);
  assert.equal(assigned.owner, "丙");
  assert.equal(assigned.release, d(4));
  assert.equal(assigned.end, d(6));
  assert.equal(independent.start, d(4));
});

test("既有排期先于无日期项预留人力，同一档期按勾选顺序匹配，失败仍向后传递日期", () => {
  const { p, data } = setup(
    task("浮动"),
    task("甲", { start: d(4) }),
    task("乙", { start: d(4) }),
    task("后续", { predecessors: [edge("甲")] }),
  );
  data.people = [worker("开发")];
  const pick = (ids, members = ["开发"]) =>
    planUnassigned(data, p, { ...options, ids, members });
  const rows = pick(["浮动", "乙", "甲", "后续"]);
  assert.deepEqual(
    rows.map((t) => [t.id, t.start]),
    [
      ["乙", d(4)],
      ["甲", ""],
      ["浮动", d(5)],
      ["后续", d(6)],
    ],
  );
  assert.match(rows[1].blocked, /原排期/);
  assert.equal(pick(["甲", "乙"])[0].owner, "开发");
  assert.equal(
    pick(["甲", "后续"], []).find((t) => t.id === "后续").start,
    d(5),
  );
  assert.equal(pick(["后续"], [])[0].start, d(5));
});

test("不追溯指派，不变更冻结、锁定、准出、缺少依赖或违反开始与完成限制的既有排期", () => {
  const { p, data } = setup(
    task("历史", { start: d(4) }),
    task("锁定", { start: d(7), locked: true }),
    task("准出", {
      start: d(8),
      delivery: {
        actual: d(8),
        repair: 0,
        unit: "work",
        testDays: 1,
        strategy: "after",
      },
    }),
    task("上游", { start: d(11), owner: "上游负责人" }),
    task("过早开始", { start: d(7), predecessors: [edge("上游")] }),
    task("过早完成", { start: d(7), predecessors: [edge("上游", "FF")] }),
    task("未排"),
    task("前置待定", { start: d(7), predecessors: [edge("未排")] }),
    task("暂停", { start: d(5), profile: [0, 0, 1] }),
  );
  data.people = [worker("开发"), worker("上游负责人")];
  const pick = (ids) =>
    planUnassigned(data, p, {
      ...options,
      today: d(5),
      ids,
      members: ["开发"],
    });
  const ids = [
    "历史",
    "锁定",
    "准出",
    "过早开始",
    "过早完成",
    "前置待定",
    "暂停",
  ];
  const rows = pick(ids);
  for (const [i, pattern] of [
    /历史|过去/,
    /锁定/,
    /准出/,
    /前置/,
    /前置/,
    /前置/,
  ].entries())
    assert.match(rows[i].blocked, pattern);
  assert.deepEqual(rows[5].missingIds, ["未排"]);
  p.freezeUntil = d(6);
  const [frozen, allowed] = pick(["历史", "暂停"]);
  assert.match(frozen.blocked, /冻结/);
  assert.equal(allowed.owner, "开发");
  const next = structuredClone(data);
  next.projects[0].rootTasks.at(-1).owner = allowed.owner;
  assert.equal(protectionError(data, next), undefined);
});

test("同批未排前置先排，既有排期不可先占前置所需日期", () => {
  const { p, data } = setup(
    task("甲"),
    task("乙", { start: d(5), predecessors: [edge("甲")] }),
  );
  data.people = [worker("开发")];
  const pick = () =>
    planUnassigned(data, p, {
      ...options,
      members: ["开发"],
      ids: ["乙", "甲"],
    });
  assert.deepEqual(
    pick().map((t) => [t.id, t.start, t.owner]),
    [
      ["甲", d(4), "开发"],
      ["乙", d(5), "开发"],
    ],
  );
  p.rootTasks[0].days = 2;
  assert.match(pick()[1].blocked, /前置/);
});
