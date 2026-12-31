import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/domain/plan.ts";
import { gapReport } from "../src/domain/gapReport.ts";
import { gapTrend, gapYear } from "../src/domain/gapTrend.ts";

const task = (id, start, days, owner = "") => ({
  id,
  name: id,
  start,
  days,
  owner,
  rate: 1,
  role: "开发",
});
const project = (id, from, to, rootTasks = []) => ({
  id,
  name: id,
  from,
  to,
  rootTasks,
  features: [],
  marks: [],
  phases: [],
});
function report(projects, calendar = {}, people = [], scope) {
  const data = { projects, calendar, people };
  const model = analyze(data);
  return { ...gapReport({ data }, model, scope), model };
}

test("全组叠加当日超载和全部未指派投入，包含岗位未知，保留项目分摊与原始事项", () => {
  const first = "2027-01-04",
    next = "2027-01-05";
  const result = report(
    [
      project("A", first, next, [
        task("later", next, 0.7),
        task("assigned", first, 0.6, "x"),
        { ...task("unknownRole", first, 0.2), role: "" },
        task("undated", "", 2),
      ]),
      project("B", first, next, [task("pending", first, 0.3)]),
    ],
    {},
    [{ id: "x", name: "甲", rate: 0.2, role: "设计", windows: [], color: 0 }],
  );
  const { projects, total, model } = result;
  const before = structuredClone(projects);
  const [m] = gapTrend(projects, {}, "month", model);
  assert.equal(m.conflict, 0.4);
  assert.equal(m.shortage, 1);
  assert.equal(m.gap, 1.6);
  assert.equal(m.unassigned, 1.2);
  assert.equal(m.gap, total.gap);
  assert.equal(m.peak, 0.9);
  assert.equal(m.peakDay, first);
  assert.deepEqual(
    m.days.map((d) => [d.day, d.gap, d.conflict, d.unassigned, d.shortage]),
    [
      [first, 0.9, 0.4, 0.5, 0.3],
      [next, 0.7, 0, 0.7, 0.7],
    ],
  );
  assert.deepEqual(m.days[0].lines.map((l) => l.item.task.id).sort(), [
    "assigned",
    "pending",
    "unknownRole",
  ]);
  assert.ok(
    m.days[0].lines.every((l) =>
      projects.some((p) => p.phases.some((h) => h.lines.includes(l))),
    ),
  );
  const [a, b] = projects.map((p) => gapTrend([p], {}, "month", model)[0]);
  assert.equal(a.peakDay, next);
  assert.equal(b.peakDay, first);
  assert.ok(m.peak < a.peak + b.peak);
  assert.equal(a.gap, 1.3);
  assert.equal(b.gap, 0.3);
  assert.deepEqual(projects, before);
});

test("跨年保留空月份和项目周期外缺口，按完整自然月和自然季度计算工作日与总需求", () => {
  const calendar = {
    "2027-01-02": true,
    "2027-01-04": false,
    "2027-01-05": false,
  };
  const { projects, total, model } = report(
    [
      project("A", "2027-01-02", "2027-01-10", [
        task("late", "2027-04-01", 0.07),
        task("early", "2026-12-31", 0.11),
        task("weekend", "2027-01-02", 0.01),
        task("close", "2027-03-31", 0.33),
      ]),
    ],
    calendar,
  );
  const months = gapTrend(projects, calendar, "month", model);
  assert.deepEqual(
    months.map((m) => [m.key, m.gap]),
    [
      ["2026-12", 0.11],
      ["2027-01", 0.01],
      ["2027-02", 0],
      ["2027-03", 0.33],
      ["2027-04", 0.07],
    ],
  );
  assert.equal(months[1].workdays, 20);
  assert.equal(months[1].demand, 0.01);
  assert.equal(months[1].peakDay, "2027-01-02");
  assert.equal(months[2].balance, 0);
  assert.deepEqual(months[2].days, []);
  assert.equal(months[2].peak, 0);
  assert.equal(months[2].peakDay, "");
  const quarters = gapTrend(projects, calendar, "quarter", model);
  assert.deepEqual(
    quarters.map((q) => [q.key, q.from, q.to, q.gap]),
    [
      ["2026-Q4", "2026-10-01", "2026-12-31", 0.11],
      ["2027-Q1", "2027-01-01", "2027-03-31", 0.34],
      ["2027-Q2", "2027-04-01", "2027-06-30", 0.07],
    ],
  );
  assert.equal(quarters[1].workdays, 63);
  assert.equal(quarters[1].balance, -0.34);
  assert.equal(quarters[1].peakDay, "2027-03-31");
  for (const periods of [months, quarters]) {
    assert.equal(
      periods.reduce((n, p) => n + Math.round(p.gap * 100), 0),
      Math.round(total.gap * 100),
    );
  }
});

test("跨季未指派投入全额计入，岗位余量不足的分摊仅作为子集", () => {
  const from = "2027-03-31",
    to = "2027-04-01";
  const { projects, model } = report(
    ["A", "B"].map((id) => project(id, from, to, [task(id + "1", from, 1.5)])),
    {},
    [{ id: "x", name: "甲", role: "开发", rate: 0.99, windows: [], color: 0 }],
  );
  const all = gapTrend(projects, {}, "quarter", model);
  const individual = projects.map((p) => gapTrend([p], {}, "quarter", model));
  assert.deepEqual(
    all.map((q) => q.shortage),
    [1.01, 0.01],
  );
  assert.deepEqual(
    individual.map((qs) => qs.map((q) => q.shortage)),
    [
      [0.51, 0.01],
      [0.5, 0],
    ],
  );
  for (const qs of individual) {
    assert.deepEqual(
      qs.map((q) => q.gap),
      [1, 0.5],
    );
    assert.deepEqual(
      qs.map((q) => q.unassigned),
      [1, 0.5],
    );
  }
  assert.equal(individual[1][1].days.length, 1);
  assert.deepEqual(
    all.map((q) => q.gap),
    [2, 1],
  );
  assert.equal(all[1].days[0].lines.length, 3);
  assert.equal(
    all[1].days[0].lines.find((l) => l.kind === "shortage").item.project.id,
    "A",
  );
});

test("无项目返回空数组，零工作日可用人力为零，完整覆盖闰月与日期上限", () => {
  assert.deepEqual(gapTrend([], {}, "quarter", report([]).model), []);
  const calendar = Object.fromEntries(
    Array.from({ length: 29 }, (_, i) => [
      "2028-02-" + String(i + 1).padStart(2, "0"),
      false,
    ]),
  );
  const { projects, model } = report(
    [project("B", "2028-02-13", "2028-03-01")],
    calendar,
  );
  const months = gapTrend(projects, calendar, "month", model);
  assert.equal(months.length, 2);
  assert.equal(months[0].to, "2028-02-29");
  assert.equal(months[0].workdays, 0);
  assert.equal(months[0].available, 0);
  assert.equal(months[0].idle, 0);
  assert.equal(months[0].booked, 0);
  assert.equal(months[1].balance, 0);
  const last = report([project("C", "2099-12-31", "2099-12-31")]);
  assert.deepEqual(
    gapTrend(last.projects, {}, "quarter", last.model).map((q) => q.to),
    ["2099-12-31"],
  );
});

test("即使同岗位余量充足也要提示未指派缺口，跨月暂停不计投入，并列峰值定位最早一天", () => {
  const from = "2027-03-31",
    to = "2027-04-05";
  const { projects, model } = report(
    [
      project("A", from, to, [
        { ...task("测试", from, 1.5), rate: 0.5, profile: [0.5, 0, 0.5, 0.5] },
        { ...task("完成", from, 1), actual: from },
      ]),
    ],
    {},
    [{ id: "x", name: "甲", rate: 1, role: "开发", windows: [], color: 0 }],
  );
  for (const unit of ["month", "quarter"]) {
    const [a, b] = gapTrend(projects, {}, unit, model);
    assert.deepEqual([a.gap, b.gap], [0.5, 1]);
    assert.equal(b.shortage, 0);
    assert.equal(b.unassigned, 1);
    assert.equal(b.peak, 0.5);
    assert.equal(b.peakDay, "2027-04-02");
    assert.deepEqual(
      b.days.map((d) => d.day),
      ["2027-04-02", to],
    );
    assert.equal(b.balance, b.workdays - 1);
  }
});

const member = (id, rate, windows = []) => ({
  id,
  name: id,
  rate,
  windows,
  role: "开发",
  color: 0,
});

test("空闲按成员逐日计算，休假不贡献人力，超载和未指派不占用其他人的空闲", () => {
  const first = "2027-01-29",
    next = "2027-01-30";
  const people = [
    member("x", 1, [{ from: next, to: next, rate: 0 }]),
    member("y", 0, [{ from: first, to: next, rate: 0.8 }]),
  ];
  const calendar = { [next]: true };
  const { projects, model, total } = report(
    [
      project("A", first, next, [
        task("ax", first, 0.7, "x"),
        task("leave", next, 0.4, "x"),
        task("ay", first, 0.3, "y"),
        task("unassigned", first, 2),
        task("undated", "", 6.5),
      ]),
      project("B", first, next, [task("bx", first, 0.6, "x")]),
    ],
    calendar,
    people,
  );
  assert.equal(total.undated, 6.5);
  for (const unit of ["month", "quarter"]) {
    const [group] = gapTrend(projects, calendar, unit, model);
    const [a] = gapTrend([projects[0]], calendar, unit, model);
    const capacity = group.workdays - 1 + 1.6;
    assert.equal(group.capacity, capacity);
    assert.equal(group.booked, 1.3);
    assert.equal(group.idle, group.workdays - 1 + 0.3);
    assert.equal(group.demand, 4);
    assert.equal(group.gap, 2.7);
    assert.equal(a.occupied, 0.6);
    assert.equal(a.booked, 0.7);
    assert.equal(a.idle, group.idle);
    assert.equal(a.demand, 3.4);
  }
});

test("跨项目按人按日扣除其他预留，超载只占该成员当日上限，未指派与同岗余量不重复扣", () => {
  const day = "2027-01-04";
  const people = [
    member("x", 0, [{ from: day, to: day, rate: 0.6 }]),
    member("y", 0, [{ from: day, to: "2027-01-05", rate: 1 }]),
  ];
  const { projects, model } = report(
    [
      project("A", day, day, [task("a", day, 0.4, "x"), task("au", day, 0.3)]),
      project("B", day, day, [task("b", day, 0.5, "x"), task("bu", day, 0.2)]),
      project("C", day, day, [task("c", day, 0.5, "x")]),
    ],
    {},
    people,
  );
  for (const unit of ["month", "quarter"]) {
    const [all] = gapTrend(projects, {}, unit, model);
    assert.deepEqual(
      [all.capacity, all.occupied, all.available, all.demand, all.balance],
      [2.6, 0, 2.6, 1.9, 0.7],
    );
    assert.equal(all.gap, 1.3);
    assert.equal(all.groupDemand, all.demand);
    assert.equal(all.outsideUnassigned, 0);
    const [a] = gapTrend([projects[0]], {}, unit, model);
    assert.deepEqual(
      [a.capacity, a.occupied, a.available, a.demand, a.balance],
      [2.6, 0.6, 2, 0.7, 1.3],
    );
    assert.equal(a.outsideUnassigned, 0.2);
    assert.equal(a.groupDemand, all.demand);
    assert.equal(a.gap, projects[0].total.gap);
  }
});

test("分支扣除同项目其他叶子及公共投入，跨月调休和可用时段按工作日折算", () => {
  const from = "2027-01-30",
    to = "2027-02-02";
  const calendar = { [from]: true, "2027-02-01": false };
  const people = [member("x", 0, [{ from: "2027-01-29", to, rate: 0.75 }])];
  const scope = new Set(["selected"]);
  const a = project("A", from, to, [
    task("selected", from, 1.5, "x"),
    task("other", from, 0.25, "x"),
    task("otherFree", from, 0.3),
    task("unknown", "", 30),
  ]);
  a.overheads = [
    {
      id: "support",
      name: "看护",
      owner: "x",
      scope: "project",
      mode: "rate",
      rate: 0.2,
    },
    {
      id: "todo",
      name: "待分配",
      owner: "",
      scope: "project",
      mode: "fixed",
      days: 0.3,
    },
  ];
  const { projects, model } = report([a], calendar, people, scope);
  const months = gapTrend(projects, calendar, "month", model, scope);
  assert.deepEqual(
    months.map((m) => [
      m.capacity,
      m.occupied,
      m.available,
      m.demand,
      m.balance,
      m.groupDemand,
      m.outsideUnassigned,
    ]),
    [
      [1.5, 0.45, 1.05, 1, 0.05, 1.9, 0.45],
      [0.75, 0.2, 0.55, 0.5, 0.05, 0.85, 0.15],
    ],
  );
  const [q] = gapTrend(projects, calendar, "quarter", model, scope);
  assert.deepEqual(
    months.map((m) => [m.booked, m.idle]),
    [
      [0.3, 0.75],
      [0.5, 0.05],
    ],
  );
  for (const field of [
    "gap",
    "demand",
    "capacity",
    "occupied",
    "idle",
    "booked",
    "available",
    "balance",
    "groupDemand",
    "outsideUnassigned",
  ])
    assert.equal(
      Math.round(q[field] * 100),
      months.reduce((n, m) => n + Math.round(m[field] * 100), 0),
      field,
    );
  const all = report([a], calendar, people);
  assert.deepEqual(
    gapTrend(all.projects, calendar, "quarter", all.model, scope),
    [q],
  );
  const [whole] = gapTrend(all.projects, calendar, "quarter", all.model);
  assert.deepEqual(
    [whole.demand, whole.balance, whole.unassigned],
    [2.75, -0.5, 0.6],
  );
});

test("完成占用保留，释放段、未排期、已完成未指派与等待不再占用", () => {
  const day = "2027-01-04";
  const done = {
    ...task("done", day, 4, "x"),
    actual: "2027-01-06",
    delivery: {
      testDays: 2,
      unit: "work",
      strategy: "parallel",
      repair: 2,
      actual: day,
      freeDevelopment: day,
      freeRepair: "2027-01-06",
    },
  };
  const { projects, model } = report(
    [
      project("A", day, day, [
        { ...task("unassignedDone", day, 1), actual: day },
        {
          ...task("wait", day, 0, "x"),
          mode: "wait",
          waitDays: 3,
          waitUnit: "work",
        },
        task("undated", "", 8, "x"),
        task("active", "2027-01-05", 0.5, "x"),
      ]),
      project("B", day, day, [done]),
    ],
    {},
    [member("x", 1)],
  );
  const [all] = gapTrend(projects, {}, "month", model);
  assert.equal(all.demand, 2.5);
  assert.equal(all.gap, 0);
  const [a] = gapTrend([projects[0]], {}, "month", model);
  assert.equal(a.occupied, 2);
  assert.equal(a.booked, 0.5);
  assert.equal(a.idle, a.workdays - 2.5);
  assert.equal(a.demand, 0.5);
  assert.equal(a.available, a.workdays - 2);
});

test("正常已指派排期越过项目边界也延伸趋势，范围外项目不扩大期间", () => {
  const jan = "2027-01-29";
  const { projects, model } = report(
    [
      project("A", jan, jan, [task("a", jan, 1.01, "x")]),
      project("B", jan, jan, [task("b", "2027-04-01", 1, "x")]),
    ],
    {},
    [member("x", 1)],
  );
  const months = gapTrend([projects[0]], {}, "month", model);
  assert.deepEqual(
    months.map((m) => [m.key, m.gap, m.demand]),
    [
      ["2027-01", 0, 1],
      ["2027-02", 0, 0.01],
    ],
  );
  assert.equal(gapTrend(projects, {}, "month", model).length, 4);
});

test("休息日内开始或结束的时段和跨期可用量不能重复计算", () => {
  const people = [
    member("x", 0.5, [
      { from: "2026-12-01", to: "2027-01-03", rate: 1 },
      { from: "2027-01-09", to: "2027-01-16", rate: 0 },
      { from: "2027-01-17", to: "2027-01-22", rate: 0.25 },
    ]),
  ];
  const { projects, model } = report(
    [project("A", "2027-01-04", "2027-01-09")],
    {},
    people,
  );
  const [jan] = gapTrend(projects, {}, "month", model);
  // 1/1 full day, 1/11–15 unavailable, 1/18–22 quarter time, 10 other half days.
  assert.equal(jan.capacity, 1 + 5 * 0.25 + 10 * 0.5);
  assert.equal(jan.balance, jan.capacity);
});

test("滚动一年以当月为第5列，短项目可看全组空闲，保留远期排期和全周期范围", () => {
  const range = gapYear("2027-02-28");
  assert.deepEqual(range, { from: "2026-10-01", to: "2027-09-30" });
  assert.deepEqual(gapYear("2000-01-01"), {
    from: "2000-01-01",
    to: "2000-12-31",
  });
  assert.deepEqual(gapYear("2099-12-31"), {
    from: "2099-01-01",
    to: "2099-12-31",
  });
  const day = "2029-05-31";
  const { projects, model } = report(
    [
      project("later", day, day, [task("future", day, 0.5)]),
      project("present", "2027-02-01", "2027-02-28", [
        task("now", "2027-02-05", 0.65, "x"),
      ]),
    ],
    {},
    [member("x", 1)],
  );
  const scope = [projects[0]];
  const raw = gapTrend(scope, {}, "month", model);
  assert.equal(raw.length, 1);
  const all = gapTrend(scope, {}, "month", model, undefined, range);
  assert.deepEqual(all.at(-1), raw[0]);
  const current = all[4];
  assert.equal(current.key, "2027-02");
  assert.equal(current.capacity, 20);
  assert.equal(current.occupied, 0.65);
  assert.equal(current.idle, 19.35);
  assert.equal(current.demand, 0);
  assert.deepEqual(
    gapTrend(scope, {}, "quarter", model).map((p) => p.key),
    ["2029-Q2"],
  );
});
