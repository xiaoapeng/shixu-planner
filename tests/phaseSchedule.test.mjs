import assert from "node:assert/strict";
import test from "node:test";
import { planUnassigned, proposeDate } from "../src/domain/autoSchedule.ts";
import { draftRisk } from "../src/domain/dependencies.ts";
import { recommend } from "../src/domain/staffing.ts";
import {
  analyze,
  coordinate,
  fitCapacity,
  nextAvailable,
  phaseLimitLabel,
  savedPhaseLimit,
  schedule,
} from "../src/domain/plan.ts";
import {
  assertPublishedChange,
  trial,
  recommend as balance,
} from "../src/domain/scenarios.ts";

const d = (n) => "2027-01-" + String(n).padStart(2, "0");
const options = { today: d(4), from: d(4) };
const task = (id, fields = {}) => ({
  id,
  name: id,
  start: "",
  owner: "",
  rate: 1,
  days: 1,
  ...fields,
});
const gate = { id: "外部阶段", advance: 1 };
const delivery = { testDays: 1, unit: "work", strategy: "after", repair: 1 };
function setup(...tasks) {
  const p = {
    id: "p",
    name: "研发",
    from: d(4),
    to: d(29),
    rootTasks: tasks,
    features: [],
    marks: [],
    phases: [{ id: "本阶段", name: "研发阶段", date: d(4) }],
  };
  const q = {
    ...p,
    id: "q",
    name: "整机",
    rootTasks: [],
    phases: [
      { id: "外部阶段", name: "集成", date: d(4) },
      { id: "下阶段", name: "验收", date: d(7) },
    ],
  };
  const data = {
    calendar: {},
    people: [
      { id: "甲", name: "甲", color: 0, role: "", rate: 1, windows: [] },
    ],
    projects: [p, q],
  };
  return { p, q, data };
}

test("同名协作项目的阶段截止在自动排期、推荐和已存排期中指向原阶段", () => {
  const t = task("执行项", { days: 4 });
  const { p, q, data } = setup(t);
  const parent = { id: "group", name: "交付", color: 0, tasks: [t] };
  p.rootTasks = [];
  p.features = [parent];
  q.phases[0].id = "sa";
  data.projects.push({
    ...q,
    id: "qb",
    phases: q.phases.map((phase, i) => ({ ...phase, id: i ? "next" : "sb" })),
  });
  for (const id of ["sa", "sb"]) {
    parent.phaseDeadline = { id, advance: 1 };
    const original = structuredClone(data);
    const m = analyze(data);
    const risk = draftRisk(data, p, t);
    const [limit] = risk.deadlines;
    const expected = "阶段截止「整机 / 集成 · 编号 " + id + "」" + d(5);
    assert.equal(limit.name, "集成");
    assert.equal(phaseLimitLabel(limit), expected);
    assert.equal(
      phaseLimitLabel(savedPhaseLimit(t, m, data.calendar)),
      expected,
    );
    const late = recommend(data, m, p, t, {
      ...options,
      from: d(6),
      target: d(22),
    });
    assert.ok(late.blocked.includes(expected), late.blocked);
    assert.ok(proposeDate(data, p, t, options).blocked.includes(expected));
    assert.deepEqual(data, original);
  }
});

test("日期试排按最早的继承截止检查完整交付，跨项目阶段和工作日历同时生效", () => {
  const dual = task("双阶段", {
    days: 2,
    delivery,
    phaseDeadline: { id: "本阶段", advance: 0 },
  });
  const { p, data } = setup();
  p.features = [
    { id: "组", name: "组", color: 0, phaseDeadline: gate, tasks: [dual] },
  ];
  const preview = () => proposeDate(data, p, dual, options);
  assert.match(preview().blocked, /集成.*2027-01-05/);
  assert.equal(preview().start, "");
  assert.match(planUnassigned(data, p, options)[0].blocked, /集成.*2027-01-05/);
  p.features[0].phaseDeadline = { ...gate, advance: 0 };
  assert.equal(preview().end, d(6));
  data.calendar[d(5)] = false;
  assert.match(preview().blocked, /集成.*2027-01-06/);
});

test("自动匹配与原档期补人均拒绝超期，不能先扣人力；已排项仍向下游传递日期", () => {
  const { p, data } = setup(
    task("已有", { start: d(4), days: 3, phaseDeadline: gate }),
    task("待排", { days: 2, delivery, phaseDeadline: gate }),
    task("可排", { days: 2, phaseDeadline: gate }),
    task("下游", { predecessors: [{ id: "已有", lag: 0 }] }),
  );
  const rows = planUnassigned(data, p, {
    ...options,
    members: ["甲"],
    ids: p.rootTasks.map((t) => t.id),
  });
  for (const row of rows.slice(0, 2)) {
    assert.match(row.blocked, /集成.*2027-01-05/);
    assert.equal(row.start, "");
    assert.equal(row.owner, undefined);
  }
  assert.deepEqual(
    rows.slice(2).map((r) => [r.start, r.end]),
    [
      [d(4), d(5)],
      [d(7), d(7)],
    ],
  );
});

test("人员倒排收紧过晚目标，禁止使用超出截止的最早方案，草稿移动后按新上级计算", () => {
  const { p, data } = setup();
  p.features = [
    { id: "组", name: "组", color: 0, phaseDeadline: gate, tasks: [] },
  ];
  const run = (t, parent = "组", target = d(20)) =>
    recommend(data, analyze(data), p, t, { ...options, target, parent });
  const t = task("新建", { days: 2 });
  const feasible = run(t);
  assert.equal(feasible.candidates[0].latest.end, d(5));
  assert.equal(feasible.target, d(5));
  assert.equal(run(t, "").candidates[0].latest.end, d(20));
  const impossible = run({ ...t, delivery });
  assert.equal(impossible.candidates[0].earliest, null);
  assert.equal(impossible.candidates[0].latest, null);
  const earlier = run(t, "组", d(4));
  assert.equal(earlier.candidates[0].earliest.end, d(5));
  assert.equal(earlier.candidates[0].latest, null);
  data.calendar[d(4)] = false;
  data.calendar[d(5)] = false;
  data.calendar[d(6)] = false;
  p.features[0].phaseDeadline = { ...gate, advance: 0 };
  assert.match(run(t).blocked, /集成.*2027-01-06.*工作日/);
});

test("自动避让、整体平移、多人力协调和发布均不能绕过阶段截止；无关历史超期不阻塞", () => {
  const a = task("受限", { owner: "甲", start: d(4), days: 2 });
  const b = task("可调", { owner: "甲", start: d(4) });
  const { p, data } = setup(b);
  p.features = [
    { id: "组", name: "组", color: 0, phaseDeadline: gate, tasks: [a] },
  ];
  const m = analyze(data);
  assert.equal(fitCapacity(a, m, {}), null);
  assert.equal(nextAvailable(a, m, {}), "");
  assert.equal(coordinate("甲", ["受限"], m, {}), null);
  const blocked = trial(data, m, "甲", ["受限"], d(4));
  assert.match(blocked.error, /集成.*2027-01-05/);
  assert.equal(blocked.changes.size, 0);
  const next = structuredClone(data);
  next.projects[0].features[0].tasks[0].profile = [0];
  assert.throws(
    () => assertPublishedChange(data, next, d(4)),
    /集成.*2027-01-05/,
  );
  const recommended = balance(
    data,
    m,
    "甲",
    ["受限", "可调"],
    d(4),
    "减少调整",
    "",
    "",
  );
  assert.equal(recommended.error, "");
  assert.equal(recommended.model.items.get("受限").end, d(5));
  assert.equal(recommended.model.items.get("可调").end, d(6));
  const prior = structuredClone(next);
  prior.projects[0].rootTasks[0].start = d(5);
  const unrelated = trial(prior, analyze(prior), "甲", ["可调"], d(4));
  assert.equal(unrelated.error, "");
  assertPublishedChange(prior, unrelated.data, d(4));
});

test("自动避让不能保留早于阶段开工的受保护投入，暂停日和仅限制后续投入时仍可排", () => {
  const a = task("开发", { owner: "甲", start: d(4), days: 2 });
  const { p, data } = setup(a);
  const draft = {
    ...a,
    predecessors: [{ id: "本阶段", type: "SS", lag: 2 }],
    phaseDeadline: { id: "本阶段", advance: 0 },
  };
  const risk = draftRisk(data, p, draft);
  assert.equal(risk.minStart, d(6));
  const policy = {
    protect: d(4),
    minStart: risk.minStart,
    finish: risk.minFinish,
    deadline: risk.deadlines[0].date,
  };
  const fit = (opts) => fitCapacity(draft, analyze(data), {}, opts);
  assert.equal(fit(policy), null);
  assert.equal(fit({ first: d(6), protect: d(4) }).end, d(6));
  p.freezeUntil = d(4);
  assert.equal(fit({ ...policy, protect: "" }), null);
  a.profile = [0];
  const proposal = fit(policy);
  assert.deepEqual(schedule({ ...draft, profile: proposal.profile }, {}).slots, [
    { day: d(6), load: 1 },
    { day: d(7), load: 1 },
  ]);
});

test("自动避让对双阶段按修复完成验算，传入草稿上限覆盖已保存上限", () => {
  const a = task("开发", {
    owner: "甲",
    start: d(4),
    days: 2,
    delivery,
    phaseDeadline: gate,
  });
  const { data } = setup(a);
  const m = analyze(data);
  assert.equal(fitCapacity(a, m, {}), null);
  assert.equal(nextAvailable(a, m, {}), "");
  assert.equal(
    fitCapacity(a, m, {}, { protect: "", first: d(4), deadline: d(6) }).end,
    d(6),
  );
  assert.equal(nextAvailable(a, m, {}, d(6)), d(4));
  assert.equal(schedule(a, {}).release, d(4));
  assert.equal(nextAvailable(a, m, {}, ""), d(4));
});

test("自然日验收恰好在周日截止可采用，晚一天则所有自动方案均不可用", () => {
  const t = task("联调", {
    owner: "甲",
    start: d(8),
    phaseDeadline: { ...gate, advance: 0 },
    delivery: { ...delivery, unit: "calendar", testDays: 2, repair: 0 },
  });
  const { p, q, data } = setup(t);
  q.phases[1].date = d(11);
  const run = () =>
    recommend(data, analyze(data), p, t, {
      ...options,
      from: d(8),
      target: d(22),
    }).candidates[0];
  assert.equal(run().latest.end, d(10));
  assert.equal(nextAvailable(t, analyze(data), {}), d(8));
  t.delivery.testDays = 3;
  assert.equal(run().earliest, null);
  assert.equal(fitCapacity(t, analyze(data), {}), null);
  assert.equal(nextAvailable(t, analyze(data), {}), "");
});

test("先检查所有候选人的完整交期，再选择满足截止的方案；起算日过晚需提示阶段截止", () => {
  const t = task("执行项", { days: 2, phaseDeadline: gate });
  const { p, data } = setup(t);
  data.people.push({ ...data.people[0], id: "乙", name: "乙" });
  data.people[0].windows = [{ from: d(4), to: d(4), rate: 0 }];
  const [row] = planUnassigned(data, p, {
    ...options,
    ids: [t.id],
    members: ["甲", "乙"],
  });
  assert.equal(row.owner, "乙");
  assert.equal(row.end, d(5));
  const late = recommend(data, analyze(data), p, t, {
    ...options,
    from: d(6),
    target: d(22),
  });
  assert.match(late.blocked, /阶段截止.*集成.*2027-01-05/);
  assert.equal(late.candidates.length, 0);
});

test("协调试排使未指派下游越过阶段截止时，整批联动保持原排期", () => {
  const { data } = setup(
    task("占用", { owner: "甲", start: d(4) }),
    task("上游", { owner: "甲", start: d(4) }),
    task("后续", {
      start: d(5),
      predecessors: [{ id: "上游", lag: 0 }],
      phaseDeadline: gate,
    }),
  );
  const before = structuredClone(data);
  const preview = trial(data, analyze(data), "甲", ["上游"], d(4), "", "", {
    editable: ["p"],
  });
  assert.match(preview.error, /阶段截止.*集成.*2027-01-05/);
  assert.equal(preview.changes.size, 0);
  assert.deepEqual(preview.data, before);
});
