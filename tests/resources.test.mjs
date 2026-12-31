import test from "node:test";
import assert from "node:assert/strict";
import { sample } from "../src/domain/sample.ts";
import { analyze, fitCapacity } from "../src/domain/plan.ts";
import { connect } from "../portable/sqlite.mjs";
import { handle } from "../src/server/service.ts";
import { report } from "../src/server/automation.ts";
import {
  protectionError,
  sameRedoProtections,
} from "../src/domain/protection.ts";

const from = "2027-01-04";
const to = "2027-01-08";
const duty = {
  id: "duty",
  owner: "p0",
  name: "软件看护",
  mode: "rate",
  rate: 0.2,
  scope: "project",
};
const task = {
  id: "work",
  name: "联调",
  owner: "p0",
  days: 1,
  rate: 1,
  start: from,
};
function setup() {
  return {
    people: sample().people,
    calendar: {},
    projects: [
      {
        id: "rd",
        name: "研发",
        from,
        to,
        phases: [
          { id: "two", name: "集成", color: 1, date: "2027-01-06" },
          { id: "one", name: "开发", color: 2, date: from },
        ],
        marks: [],
        features: [],
        rootTasks: [task],
        overheads: [duty],
      },
    ],
  };
}
test("看护按项目工作日进入全组占用，固定量守恒、能超载、跨项目避让", () => {
  const d = setup(),
    p = d.projects[0];
  p.rootTasks = [];
  d.projects.push({
    ...p,
    id: "other",
    name: "另一项目",
    phases: [],
    overheads: [],
    rootTasks: [task],
  });
  const m = analyze(d);
  assert.equal(m.items.get("duty")?.task.days, 1);
  assert.equal(m.conflicts.length, 1);
  assert.equal(fitCapacity(task, m, {}).end, "2027-01-05");
  const r = report(d, {}).projects[0];
  assert.equal(r.overheads[0].days, 1);
  assert.equal(r.effort[0].days, 1);
  assert.equal(r.demand.total.days, 1);
  p.overheads = [
    {
      id: "fixed",
      owner: "p0",
      name: "架构",
      mode: "fixed",
      scope: "phase",
      phaseId: "two",
      days: 3.01,
    },
  ];
  const item = analyze(d).items.get("fixed");
  assert.deepEqual(
    item.slots.map((x) => x.day),
    ["2027-01-06", "2027-01-07", "2027-01-08"],
  );
  assert.equal(
    item.slots.reduce((n, s) => n + Math.round(s.load * 100), 0),
    301,
  );
  assert.equal(analyze(d).conflicts.length, 1);
});
test("阶段边界、调休、未分配、冻结保护同步重算，固定范围独立", () => {
  const d = setup(),
    p = d.projects[0];
  p.freezeUntil = from;
  p.overheads = [
    {
      id: "phase",
      name: "阶段",
      owner: "",
      scope: "project",
      mode: "phases",
      rates: { one: 0.25, two: 0.5 },
    },
    { ...duty, scope: "custom", from, to },
  ];
  const base = structuredClone(d);
  p.phases[0].date = "2027-01-05";
  p.to = "2027-01-11";
  d.calendar["2027-01-07"] = false;
  const m = analyze(d);
  assert.equal(m.items.get("phase")?.task.days, 2.25);
  assert.equal(m.items.get("duty")?.task.days, 0.8);
  assert.ok(!m.cells.has("/" + from));
  assert.equal(protectionError(base, d), undefined);
  p.overheads[1].rate = 0.3;
  assert.match(protectionError(base, d), /冻结/);
});
const flags = {
  resources: true,
  featureTree: true,
  planning: true,
  dependencyTree: true,
};
async function fixture(t) {
  const db = connect(":memory:");
  t.after(() => db.close());
  const call = async (op, args = {}, id = "admin") => {
    const r = await handle(db, { id, name: id }, { op, ...args }, "");
    return { ...(await r.json()), status: r.status };
  };
  const first = await call("read");
  return { first, call };
}
test("旧计划无损读写，资源计划拒绝降级、越权与过期写，预演发布和快照保留", async (t) => {
  const { call, first } = await fixture(t);
  assert.equal(first.resources, true);
  const old = await call("save", {
    data: first.data,
    revision: first.revision,
  });
  assert.deepEqual(old.data, first.data);
  const data = setup();
  data.projects[0].rootTasks.push(
    { ...task, id: "todo", owner: "", days: 0.01, role: "开发" },
    { ...task, id: "event", mode: "event", days: 0, owner: "" },
    {
      ...task,
      id: "wait",
      mode: "wait",
      days: 0,
      waitDays: 3,
      waitUnit: "calendar",
    },
    { ...task, id: "estimate", mode: "unknown", start: "", days: 0 },
  );
  const submit = { data, revision: old.revision };
  assert.equal(
    (await call("save", { ...submit, ...flags, resources: undefined })).status,
    400,
  );
  const result = await call("save", { ...flags, ...submit });
  assert.equal(result.status, 200, result.error);
  assert.equal((await call("save", { ...flags, ...submit })).status, 409);
  assert.deepEqual(
    (await call("version", { revision: result.revision })).data,
    result.data,
  );
  const joined = await call("join", {}, "member");
  const revision = joined.revision;
  assert.equal(
    (
      await call("save", {
        ...flags,
        data: first.data,
        revision,
        resources: undefined,
      })
    ).status,
    409,
  );
  const ops = [
    {
      op: "set",
      path: ["projects", "rd", "overheads", "duty", "rate"],
      value: 0.4,
    },
  ];
  for (const op of ["preview", "batch"]) {
    assert.equal((await call(op, { revision, ops })).status, 409);
    assert.equal(
      (await call(op, { ...flags, revision, ops }, "member")).status,
      403,
    );
    assert.equal(
      (await call(op, { ...flags, revision: revision - 1, ops })).status,
      409,
    );
  }
  const preview = await call("preview", { ...flags, revision, ops });
  assert.equal(preview.projects[0].overheads[0].days, 2);
  const edited = structuredClone(data);
  edited.projects[0].overheads[0].rate = 0.4;
  assert.equal(
    (await call("save", { ...flags, revision, data: edited }, "member")).status,
    403,
  );
  assert.equal(
    (
      await call("publish", {
        ...flags,
        revision,
        data: edited,
        reason: "尝试修改公共投入",
      })
    ).status,
    400,
  );
  assert.equal((await call("read")).revision, revision);
  assert.equal((await call("batch", { ...flags, revision, ops })).status, 200);
  assert.equal((await call("read")).data.projects[0].overheads[0].rate, 0.4);
});
test("非法工时、混用模式、无效日期和悬空阶段不写入", async (t) => {
  const { call, first } = await fixture(t);
  for (const patch of [
    { days: 0 },
    { days: 0.001 },
    { mode: "event", days: 1 },
    { mode: "wait", days: 0 },
    { mode: "unknown", days: 0 },
    { mode: "event", days: 0, profile: [1] },
    { role: "x".repeat(31) },
  ]) {
    const data = setup();
    data.projects[0].rootTasks = [{ ...task, ...patch }];
    assert.equal(
      (await call("save", { ...flags, data, revision: first.revision })).status,
      400,
    );
  }
  for (const patch of [
    { id: "work" },
    { owner: "bad" },
    { scope: "phase", phaseId: "bad" },
    { scope: "custom", from: to, to: from },
    { rate: 0 },
    { rate: 1.2 },
    { rate: undefined, mode: "phases", rates: { bad: 1 } },
    { mode: "fixed", days: 2 },
    {
      mode: "fixed",
      days: 2,
      rate: undefined,
      scope: "custom",
      from: "2027-01-09",
      to: "2027-01-10",
    },
  ]) {
    const data = setup();
    data.projects[0].overheads = [{ ...duty, ...patch }];
    const res = await call("save", {
      ...flags,
      data,
      revision: first.revision,
    });
    assert.equal(res.status, 400, JSON.stringify(patch));
  }
  assert.equal((await call("read")).revision, first.revision);
});
test("重做按编号核对保护和执行事实，忽略树序与基线字段顺序", () => {
  const before = setup();
  const p = before.projects[0];
  p.review = { baseline: 2, original: 1 };
  p.freezeUntil = from;
  p.rootTasks = [
    { ...task, id: "a", locked: true },
    { ...task, id: "b", locked: true, actual: from },
    {
      ...task,
      id: "c",
      delivery: {
        repair: 0.2,
        testDays: 1,
        unit: "work",
        strategy: "after",
        actual: from,
        repairing: true,
      },
    },
  ];
  const next = structuredClone(before);
  const q = next.projects[0];
  q.review = { original: 1, baseline: 2 };
  q.features.push({
    id: "release",
    name: "发布",
    color: 1,
    tasks: [q.rootTasks.splice(1, 1)[0]],
  });
  next.people.reverse();
  assert.ok(sameRedoProtections(before, next));
  for (const edit of [
    (p) => (p.rootTasks[0].locked = false),
    (p) => (p.rootTasks[0].id = "new"),
    (p) => (p.features[0].tasks[0].actual = to),
    (p) => (p.rootTasks[1].delivery.actual = to),
    (p) => (p.rootTasks[1].delivery.repairing = false),
    (p) => p.review.baseline++,
    (p) => (p.review.actual = to),
    (p) => (p.freezeUntil = to),
    (p) => (p.id = "other"),
    (_, d) => d.people.pop(),
  ]) {
    const changed = structuredClone(next);
    edit(changed.projects[0], changed);
    assert.equal(sameRedoProtections(before, changed), false, String(edit));
    assert.equal(sameRedoProtections(changed, before), false, String(edit));
  }
});

test("项目改名、调序和局部修改不重算未变的锁定与冻结投入", () => {
  const before = setup();
  const p = before.projects[0];
  p.freezeUntil = to;
  p.rootTasks = Array.from({ length: 120 }, (_, i) => ({
    ...task,
    id: "work" + i,
    days: 2,
    locked: i % 2 === 0,
  }));
  const after = structuredClone(before);
  const q = after.projects[0];
  q.name = "新名称";
  q.rootTasks.reverse();
  let reads = 0;
  const calendar = () =>
    new Proxy(
      {},
      {
        get(obj, k) {
          if (typeof k === "string" && k.startsWith("2027-")) reads++;
          return Reflect.get(obj, k);
        },
      },
    );
  before.calendar = calendar();
  after.calendar = calendar();
  assert.equal(protectionError(before, after), undefined);
  assert.equal(protectionError(after, before), undefined);
  assert.equal(reads, 0, "名称和行序不影响排期");
  q.rootTasks[0].profile = [0.5];
  assert.match(protectionError(before, after), /已冻结至/);
  assert.ok(reads > 0 && reads < 20, "只比较已改变的任务");
  delete q.rootTasks[0].profile;
  q.rootTasks.push({ ...task, id: "extra" });
  assert.match(protectionError(before, after), /已冻结至/);
  assert.match(protectionError(after, before), /已冻结至/);
  q.rootTasks.pop();
  after.calendar[from] = false;
  assert.match(protectionError(before, after), /已锁定/);
});

test("冻结期内补班、改休都指出具体的同名项目和公共投入，期外可调整", () => {
  const d = setup();
  const p = d.projects[0];
  p.freezeUntil = from;
  p.rootTasks = [];
  p.overheads = [
    { ...duty, scope: "custom", from, to: from },
    { ...duty, id: "later", scope: "custom", from: to, to },
  ];
  d.projects.push({ ...p, id: "other", overheads: [] });
  const rest = structuredClone(d);
  rest.calendar[from] = false;
  for (const [before, after] of [
    [d, rest],
    [rest, d],
  ]) {
    const error = protectionError(before, after);
    assert.match(error, /研发 · 编号 rd \/ 公共投入 \/ 软件看护 · 编号 duty/);
    assert.match(error, /已冻结至 2027-01-04/);
  }
  const outside = structuredClone(d);
  outside.calendar[to] = false;
  assert.equal(protectionError(d, outside), undefined);
});
test("冻结区内事件和等待日期受保护，锁定任务不能改成另一种工期", () => {
  const d = setup(),
    p = d.projects[0];
  p.rootTasks = [{ ...task, mode: "event", days: 0, owner: "" }];
  p.freezeUntil = from;
  const moved = structuredClone(d);
  moved.projects[0].rootTasks[0].start = to;
  assert.match(protectionError(d, moved), /冻结/);
  delete p.freezeUntil;
  p.rootTasks[0].locked = true;
  const changed = structuredClone(d);
  Object.assign(changed.projects[0].rootTasks[0], {
    mode: "wait",
    waitDays: 1,
    waitUnit: "work",
  });
  assert.match(protectionError(d, changed), /锁定/);
});
test("阶段名与内置属性同名且未单独设置时，需求和每日投入仍是有效数字", async (t) => {
  const { call, first } = await fixture(t);
  const data = setup(),
    p = data.projects[0];
  p.phases[1].id = "constructor";
  p.overheads = [
    {
      id: "phase",
      name: "看护",
      owner: "",
      scope: "project",
      mode: "phases",
      rates: { two: 0.5 },
    },
  ];
  const saved = await call("save", {
    ...flags,
    data,
    revision: first.revision,
  });
  assert.equal(saved.status, 200);
  const r = await call("report");
  assert.equal(r.projects[0].overheads[0].timeline[0].load, 0);
  assert.equal(r.projects[0].demand.total.days, 2.5);
});
test("待分配任务已有冻结投入时不推荐无法保存的改派或避让", async () => {
  const { recommend } = await import("../src/domain/staffing.ts");
  const d = setup(),
    p = d.projects[0];
  p.rootTasks = [{ ...task, owner: "" }];
  p.freezeUntil = from;
  const m = analyze(d);
  const options = { from, today: from, target: to };
  assert.match(recommend(d, m, p, p.rootTasks[0], options).blocked, /冻结/);
  assert.equal(fitCapacity(task, m, {}, { first: from, protect: from }), null);
  delete p.freezeUntil;
  assert.ok(
    recommend(d, m, p, p.rootTasks[0], { ...options, today: "2027-01-05" })
      .candidates.length,
  );
  assert.ok(fitCapacity(task, m, {}, { first: from, protect: from }));
});
