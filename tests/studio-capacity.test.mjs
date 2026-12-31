import assert from "node:assert/strict";
import test from "node:test";
import { analyze, schedule } from "../src/domain/plan.ts";
import { groupStudioTasks } from "../src/domain/studioOrder.ts";
import { replay, rebaseActions, run } from "../src/ui/studio/draft.ts";
import {
  assignStudio,
  previewAssignee,
  fixStudio,
  moveStudio,
  releaseStudio,
  studioBlocked,
  studioRemaining,
} from "../src/domain/studioCapacity.ts";

const d = (n) => "2027-01-" + String(n).padStart(2, "0");
const today = d(1);
const task = (id, fields = {}) => ({
  id,
  name: id,
  owner: "",
  start: "",
  rate: 1,
  days: 1,
  ...fields,
});
const person = (id) => ({
  id,
  name: id,
  windows: [],
  color: 0,
  rate: 1,
  role: "",
});
function setup(...tasks) {
  const p = {
    id: "p",
    name: "座舱",
    from: d(1),
    to: d(31),
    marks: [],
    phases: [],
    features: [],
    rootTasks: tasks,
  };
  const q = { ...p, id: "q", name: "其他项目", rootTasks: [] };
  return {
    projects: [p, q],
    calendar: { [d(1)]: false },
    people: [person("zhou"), person("lin")],
  };
}
const assign = (data, ids, owner = "zhou") =>
  assignStudio(data, "p", ids, owner, today);
const tasks = (data) => data.projects[0].rootTasks;
const studio = (data) => data.projects[0].studio;

test("显式按余量改派从原首投起算，跨项目余 0.5 的新成员分两天接下 1 人日", () => {
  const data = setup(task("a", { start: d(7), owner: "lin", profile: [0] }));
  data.projects[1].rootTasks = [
    task("taken", { owner: "zhou", start: d(8), days: 1, rate: 0.5 }),
  ];
  const previous = structuredClone(data);
  assert.throws(() => assign(data, ["a"]), /人力冲突/);
  const next = assignStudio(data, "p", ["a"], "zhou", today, true);
  const model = analyze(next);
  assert.deepEqual(model.items.get("a").slots, [
    { day: d(8), load: 0.5 },
    { day: d(11), load: 0.5 },
  ]);
  assert.equal(tasks(next)[0].days, 1);
  assert.equal(tasks(next)[0].rate, 1);
  assert.equal(tasks(next)[0].owner, "zhou");
  assert.equal(studioRemaining(model, "lin", d(8), data.calendar), 1);
  assert.equal(studioRemaining(model, "zhou", d(8), data.calendar), 0);
  assert.deepEqual(model.conflicts, []);
  assert.equal(next.projects[1], data.projects[1]);
  assert.deepEqual(data, previous);
});

test("候选人只试算一次，两种分人方案与真实改派一致，返回完整工作组且不自动修复无关的依赖", () => {
  const data = setup(task("a", { start: d(4), owner: "lin" }));
  data.projects.push({
    ...data.projects[1],
    id: "r",
    rootTasks: [task("out")],
  });
  let claims = 0;
  data.projects[1].overheads = [
    {
      id: "duty",
      name: "值守",
      owner: "zhou",
      mode: "rate",
      rate: 0,
      get scope() {
        claims++;
        return "project";
      },
    },
  ];
  const preview = () => previewAssignee(data, "p", ["a"], "zhou", today);
  for (const load of [0, 0.5]) {
    data.projects[1].overheads[0].rate = load;
    claims = 0;
    const proposal = preview();
    assert.equal(proposal.refit, load > 0);
    const calls = claims;
    assert.ok(calls > 0);
    claims = 0;
    assert.deepEqual(
      proposal.data,
      assignStudio(data, "p", ["a"], "zhou", today, load > 0),
    );
    assert.equal(claims, calls);
    assert.equal(proposal.data.projects[2], data.projects[2]);
  }
  data.projects[1].overheads = [];
  tasks(data).push(task("prev", { owner: "lin", start: d(6) }));
  tasks(data)[0].predecessors = [{ id: "prev", lag: 0 }];
  assert.throws(preview, /前置依赖/);
  tasks(data).unshift(task("b", { owner: "lin", start: d(4) }));
  data.people[0].rate = 0.5;
  assert.throws(
    () => previewAssignee(data, "p", ["b", "a"], "zhou", today),
    /前置依赖/,
  );
});

test("候选改派保留跨项目依赖和本人的全部占用，不为旁系项目的其他成员展开日历", () => {
  const data = setup(
    task("a", {
      owner: "lin",
      start: d(8),
      predecessors: [{ id: "pre", lag: 0 }],
    }),
    task("b", {
      owner: "lin",
      days: 0.5,
      start: d(11),
      predecessors: [{ id: "a", lag: 0 }],
      phaseDeadline: { id: "deadline", advance: 0 },
    }),
    task("pending"),
  );
  const [p, q] = data.projects;
  p.studio = { order: ["b", "a", "pending"], batches: [["a", "b"]], fixed: [] };
  const charge = (id, rate) => ({
    id,
    name: id,
    scope: "project",
    mode: "rate",
    rate,
    owner: "zhou",
  });
  let otherReads = 0;
  const sibling = {
    ...q,
    id: "sibling",
    overheads: [charge("support", 0.2)],
    rootTasks: [
      task("reserved", { owner: "zhou", start: d(8), days: 0.4, rate: 0.2 }),
      task("other", { owner: "lin", start: d(14) }),
      {
        ...task("outside", { owner: "lin" }),
        get start() {
          otherReads++;
          return d(15);
        },
      },
    ],
  };
  const linked = {
    ...q,
    id: "linked",
    rootTasks: [task("base", { owner: "lin", start: d(6) })],
  };
  data.projects.push(sibling, linked);
  q.phases = [
    { id: "deadline", name: "验收", date: d(1), color: 0 },
    { id: "next", name: "后续", date: d(15), color: 1 },
  ];
  q.rootTasks = [
    task("pre", {
      owner: "lin",
      start: d(7),
      predecessors: [{ id: "base", lag: 0 }],
    }),
    task("post", {
      owner: "lin",
      start: d(13),
      predecessors: [{ id: "b", lag: 0 }],
    }),
  ];
  q.overheads = [charge("duty", 0.1)];
  const ids = ["a", "b", "pending"];
  const preview = () => previewAssignee(data, "p", ids, "zhou", today);
  const full = () => assignStudio(data, "p", ids, "zhou", today, true);
  const execute = () =>
    run(data, "p", today, { kind: "assign", owner: "zhou", ids, refit: true });
  const result = preview();
  assert.equal(otherReads, 0);
  assert.equal(result.refit, true);
  assert.deepEqual(result.data, full());
  assert.deepEqual(result.data, execute());
  assert.deepEqual(result.data, groupStudioTasks(result.data, "p", ids));
  assert.deepEqual(studio(result.data), {
    order: ids,
    batches: [["a", "b"]],
    fixed: [],
  });
  assert.deepEqual(tasks(result.data)[2], { ...tasks(data)[2], owner: "zhou" });
  assert.deepEqual(analyze(result.data).items.get("a").slots, [
    { day: d(8), load: 0.5 },
    { day: d(11), load: 0.5 },
  ]);
  assert.equal(tasks(result.data)[1].start, d(12));
  assert.equal(result.data.projects[2], sibling);
  q.phases[1].date = d(12);
  for (const trial of [preview, full, execute])
    assert.throws(trial, /阶段|交付/);
  q.phases[1].date = d(15);
  q.rootTasks[0].start = d(8);
  for (const trial of [preview, full, execute])
    assert.throws(trial, /前置依赖/);
});

test("原负责人已超载时重选不改期，一起分给他的新增任务从下一可用日开始", () => {
  const data = setup(
    task("a", { owner: "zhou", start: d(4) }),
    task("b", { owner: "lin", start: d(4) }),
  );
  data.projects[1].rootTasks = [
    task("taken", { owner: "zhou", start: d(4), days: 0.25 }),
  ];
  const first = previewAssignee(data, "p", ["a"], "zhou", today);
  assert.equal(first.refit, false);
  assert.deepEqual(tasks(first.data), tasks(data));
  const both = previewAssignee(data, "p", ["a", "b"], "zhou", today);
  assert.equal(both.refit, true);
  assert.deepEqual(tasks(both.data)[0], tasks(data)[0]);
  assert.equal(tasks(both.data)[1].start, d(5));
  assert.equal(
    studioRemaining(analyze(both.data), "zhou", d(4), data.calendar),
    -0.25,
  );
});

test("按余量改派保留能承接的原曲线和待排状态，继承依赖并遵守技能、锁定与阶段截止", () => {
  const data = setup(
    task("a", { start: d(4), owner: "lin" }),
    task("b", {
      start: d(5),
      owner: "lin",
      predecessors: [{ id: "a", lag: 0 }],
    }),
    task("c", { start: d(12), profile: [0, 0.4, 0, 0.6] }),
    task("d"),
    task("e", { start: d(4), owner: "zhou", days: 0.3 }),
  );
  data.projects[1].overheads = [
    {
      id: "support",
      name: "轮值",
      owner: "zhou",
      scope: "project",
      mode: "rate",
      rate: 0.2,
    },
  ];
  const transfer = () =>
    assignStudio(data, "p", ["a", "b", "c", "d", "e"], "zhou", today, true);
  const next = transfer();
  const model = analyze(next);
  assert.deepEqual(model.items.get("a").slots, [
    { day: d(4), load: 0.5 },
    { day: d(5), load: 0.5 },
  ]);
  assert.deepEqual(model.items.get("b").slots, [
    { day: d(6), load: 0.8 },
    { day: d(7), load: 0.2 },
  ]);
  assert.deepEqual(tasks(next)[2], { ...tasks(data)[2], owner: "zhou" });
  assert.deepEqual(tasks(next)[3], { ...tasks(data)[3], owner: "zhou" });
  assert.deepEqual(tasks(next)[4], tasks(data)[4]);
  assert.deepEqual(model.conflicts, []);
  const b = tasks(data)[1];
  b.skills = [{ name: "架构", level: 3 }];
  assert.throws(transfer, /技能/);
  delete b.skills;
  b.locked = true;
  assert.throws(transfer, /锁定/);
  delete b.locked;
  data.projects[0].freezeUntil = d(4);
  assert.throws(transfer, /冻结/);
  delete data.projects[0].freezeUntil;
  b.phaseDeadline = { id: "phase", advance: 0 };
  data.projects[0].phases = [
    { id: "phase", name: "交付", date: d(1), color: 0 },
    { id: "next", name: "后续", date: d(7), color: 1 },
  ];
  const before = structuredClone(data);
  assert.throws(transfer, /阶段|交付/);
  assert.deepEqual(data, before);
});

test("按余量改派重算跟随最新余量，保留后续操作，异端改了原曲线应停止", () => {
  const data = setup(task("a", { start: d(4), owner: "lin" }));
  data.people[0].rate = 0.5;
  const base = { data, pid: "p", day: today, revision: 1 };
  const change = { kind: "assign", ids: ["a"], owner: "zhou", refit: true };
  const assigned = replay(base, [change], true);
  const draft = replay(
    base,
    [change, { kind: "move", ids: ["a"], start: d(8) }],
    true,
  );
  const remote = structuredClone(base);
  remote.data.projects[1].rootTasks = [
    task("taken", { owner: "zhou", start: d(4), days: 0.5 }),
  ];
  const rebased = replay(remote, rebaseActions(base, assigned));
  assert.equal(rebased.project.rootTasks[0].start, d(5));
  const history = [];
  const result = replay(remote, rebaseActions(base, draft), false, history);
  assert.equal(result.project.rootTasks[0].start, d(8));
  assert.deepEqual(history[1].project, rebased.project);
  remote.data.projects[0] = structuredClone(assigned.project);
  assert.equal(replay(remote, rebaseActions(base, assigned)).actions.length, 0);
  remote.data.projects[0] = structuredClone(data.projects[0]);
  tasks(remote.data)[0].profile = [0.7];
  assert.throws(
    () => replay(remote, rebaseActions(base, draft)),
    /第 1 步.*逐日投入/,
  );
});

test("双阶段按余量改派保留修复投入，未准出时仍核对冻结、历史、技能和可用期", () => {
  const delivery = {
    testDays: 2,
    unit: "work",
    strategy: "custom",
    repair: 0.2,
    profile: [0, 0.2],
  };
  const data = setup(
    task("a", { owner: "lin", start: d(4), days: 1.2, delivery }),
  );
  const transfer = (day = today) =>
    assignStudio(data, "p", ["a"], "zhou", day, true);
  data.people[0].rate = 0.5;
  const next = transfer();
  const entry = analyze(next).items.get("a");
  assert.equal(entry.release, d(5));
  assert.equal(entry.end, d(7));
  assert.deepEqual(entry.repairSlots, [{ day: d(7), load: 0.2 }]);
  assert.deepEqual(tasks(next)[0].delivery, delivery);
  assert.throws(() => transfer(d(5)), /历史/);
  data.people[0].rate = 0.1;
  assert.throws(() => transfer(), /修复/);
  data.people[0].rate = 0;
  assert.throws(() => transfer(), /修复/);
  tasks(data)[0].delivery.actual = d(4);
  assert.throws(() => transfer(), /已开发准出/);
  delete tasks(data)[0].delivery.actual;
  tasks(data)[0].skills = [{ name: "测试", level: 1 }];
  assert.throws(() => transfer(), /技能/);
});

test("分人受阻时准确标明同名执行项的编号或上级路径", () => {
  for (const id of ["a", "b"]) {
    const data = setup(
      task("a", { name: "开发" }),
      task("b", { name: "开发" }),
    );
    const failing = tasks(data).find((t) => t.id === id);
    failing.skills = [{ name: "专项联调", level: 5 }];
    assert.throws(
      () => assign(data, ["a", "b"]),
      new RegExp("开发 · 编号 " + id + "」要求技能"),
    );
    delete failing.skills;
    failing.start = d(4);
    data.people[0].windows = [{ from: d(4), to: d(4), rate: 0.99 }];
    assert.throws(
      () => assign(data, ["a", "b"]),
      new RegExp("开发 · 编号 " + id + "」.*2027-01-04"),
    );
    failing.locked = true;
    data.projects[0].features = [
      {
        id: "group",
        name: "支付端",
        color: 0,
        tasks: [failing],
      },
    ];
    data.projects[0].rootTasks = tasks(data).filter((t) => t.id !== id);
    assert.throws(() => assign(data, ["a", "b"]), /支付端 \/ 开发」已锁定/);
  }
});

test("连续平移只复制选中的根任务和子任务，保留每步快照与未改动的分支", () => {
  const item = (id) =>
    task(id, { owner: "zhou", start: d(4), profile: [0.4, 0.6] });
  const data = setup(item("root"), item("other"));
  const p = data.projects[0];
  p.features = [
    { id: "f", name: "模块", color: 0, tasks: [item("child"), item("peer")] },
    { id: "g", name: "其他模块", color: 1, tasks: [item("outside")] },
  ];
  const ids = ["root", "child"];
  p.studio = {
    order: [...ids, "other", "peer", "outside"],
    batches: [ids],
    fixed: [],
  };
  const before = structuredClone(data);
  const first = moveStudio(data, "p", ids, d(5), today);
  const second = moveStudio(first, "p", ids, d(6), today);
  const saved = first.projects[0],
    next = second.projects[0];
  assert.deepEqual(data, before);
  assert.deepEqual(
    [saved.rootTasks[0].start, saved.features[0].tasks[0].start],
    [d(5), d(5)],
  );
  assert.deepEqual(
    [next.rootTasks[0].start, next.features[0].tasks[0].start],
    [d(6), d(6)],
  );
  assert.equal(next.rootTasks[1], p.rootTasks[1]);
  assert.equal(next.features[0].tasks[1], p.features[0].tasks[1]);
  assert.equal(next.features[1], p.features[1]);
  assert.notEqual(next.rootTasks[0].profile, saved.rootTasks[0].profile);
});

test("相同排期仍逐项检查保护，非均匀曲线按实际首投核对冻结日", () => {
  const ids = ["a", "b", "c"];
  const data = setup(
    ...ids.map((id) => task(id, { owner: "zhou", start: d(7) })),
  );
  data.projects[0].studio = { order: ids, batches: [ids], fixed: [] };
  const last = tasks(data)[2];
  const move = () => moveStudio(data, "p", ids, d(4), today);
  last.locked = true;
  assert.throws(move, /已锁定/);
  delete last.locked;
  last.actual = d(8);
  assert.throws(move, /已完成/);
  delete last.actual;
  data.projects[0].freezeUntil = d(4);
  tasks(data)[0].profile = [0, 1];
  tasks(data)[1].profile = [0, 1];
  assert.throws(move, /「c」.*冻结/);
  last.profile = [0, 1];
  assert.deepEqual(
    tasks(move()).map((t) => schedule(t, data.calendar).slots[0].day),
    [d(5), d(5), d(5)],
  );
  assert.deepEqual(
    tasks(data).map((t) => t.start),
    [d(7), d(7), d(7)],
  );
});

test("同一项目的公共投入复用阶段和工作日，调休后重新计算且不混用不同范围", () => {
  const data = setup();
  const project = data.projects[1];
  const phases = [
    { id: "late", date: d(6) },
    { id: "early", date: d(4) },
  ];
  let scans = 0,
    reads = 0;
  Object.defineProperty(project, "phases", {
    get() {
      scans++;
      return phases;
    },
  });
  Object.defineProperty(data.calendar, d(5), {
    configurable: true,
    get() {
      reads++;
      return true;
    },
  });
  const common = {
    owner: "zhou",
    name: "值守",
    scope: "project",
    mode: "phases",
  };
  project.to = d(7);
  project.overheads = [
    { ...common, id: "a", rates: { early: 0.1 } },
    { ...common, id: "b", rates: { late: 0.2 } },
    {
      ...common,
      id: "c",
      mode: "rate",
      scope: "phase",
      phaseId: "late",
      rate: 0.3,
    },
    { ...common, id: "d", mode: "fixed", days: 0.05 },
    {
      ...common,
      id: "e",
      mode: "rate",
      scope: "custom",
      from: d(6),
      to: d(6),
      rate: 0.4,
    },
  ];
  const first = analyze(data);
  const loads = (model, id) => model.items.get(id).timeline.map((s) => s.load);
  assert.deepEqual(loads(first, "a"), [0.1, 0.1, 0, 0]);
  assert.deepEqual(loads(first, "b"), [0, 0, 0.2, 0.2]);
  assert.deepEqual(loads(first, "c"), [0.3, 0.3]);
  assert.deepEqual(loads(first, "d"), [0.01, 0.02, 0.01, 0.01]);
  assert.deepEqual(loads(first, "e"), [0.4]);
  assert.equal(scans, 1);
  assert.equal(reads, 1);
  data.calendar = { [d(1)]: false, [d(5)]: false };
  const next = analyze(data);
  assert.deepEqual(loads(next, "a"), [0.1, 0, 0]);
  assert.deepEqual(loads(next, "d"), [0.02, 0.01, 0.02]);
  assert.equal(scans, 2);
});

test("逐批试排只展开候选人的公共投入，保留跨项目占用和其他成员的原始数据", () => {
  const data = setup(task("a"), task("b", { owner: "lin" }));
  let expanded = 0;
  const support = {
    id: "support",
    name: "看护",
    scope: "project",
    mode: "rate",
    rate: 0.25,
  };
  data.projects[1].overheads = [
    { ...support, owner: "zhou" },
    {
      ...support,
      id: "other",
      owner: "lin",
      get scope() {
        expanded++;
        return "project";
      },
    },
  ];
  const grouped = assign(data, ["a"]);
  const next = moveStudio(grouped, "p", ["a"], d(4), today);
  assert.equal(expanded, 0);
  assert.deepEqual(schedule(tasks(next)[0], data.calendar).slots, [
    { day: d(4), load: 0.75 },
    { day: d(5), load: 0.25 },
  ]);
  assert.equal(
    studioRemaining(analyze(next), "lin", d(4), data.calendar),
    0.75,
  );
  assert.ok(expanded > 0);
});

test("首放与重排按优先级逐日扣除跨项目工作、公共投入、固定投入和本批占用", () => {
  const data = setup(
    task("a", { days: 1.1 }),
    task("b", { days: 0.4 }),
    task("ccc"),
  );
  data.projects[1].rootTasks.push(
    task("other", { owner: "zhou", start: d(4), days: 0.2 }),
  );
  data.projects[1].overheads = [
    {
      id: "support",
      name: "看护",
      owner: "zhou",
      scope: "project",
      mode: "rate",
      rate: 0.1,
    },
  ];
  data.people[0].windows = [{ from: d(5), to: d(5), rate: 0.6 }];
  data.calendar[d(6)] = false;
  data.calendar[d(9)] = true;
  const snapshot = structuredClone(data);
  const fixed = fixStudio(data, "p", "ccc", "zhou", d(1), d(31), 0.1, today);
  assert.equal(tasks(fixed)[2].days, 2);
  assert.equal(tasks(fixed)[2].start, d(1));
  assert.equal(schedule(tasks(fixed)[2], data.calendar).end, d(29));
  assert.equal(studioRemaining(analyze(fixed), "zhou", d(6), data.calendar), 0);
  assert.equal(
    studioRemaining(analyze(fixed), "zhou", d(9), data.calendar),
    0.8,
  );
  const grouped = assign(fixed, ["b", "a"]);
  assert.deepEqual(studio(grouped).batches, [["a", "b"]]);
  assert.equal(tasks(grouped)[0].owner, "zhou");
  assert.equal(tasks(grouped)[0].start, "");
  const next = moveStudio(grouped, "p", ["b", "a"], d(4), today);
  const model = analyze(next);
  assert.deepEqual(model.items.get("a").slots, [
    { day: d(4), load: 0.6 },
    { day: d(5), load: 0.4 },
    { day: d(7), load: 0.1 },
  ]);
  assert.deepEqual(model.items.get("b").slots, [{ day: d(7), load: 0.4 }]);
  assert.deepEqual(model.conflicts, []);
  assert.equal(studioRemaining(model, "zhou", d(7), data.calendar), 0.3);
  const again = moveStudio(next, "p", ["a", "b"], d(4), today, true);
  assert.deepEqual(tasks(again), tasks(next));
  assert.deepEqual(tasks(again)[2], tasks(fixed)[2]);
  assert.deepEqual(data, snapshot);
});

test("首放核对技能、前置依赖、冻结日和阶段截止，失败不部分落位", () => {
  const data = setup(
    task("a", { skills: [{ name: "UI", level: 2 }] }),
    task("b", {
      predecessors: [{ id: "a", lag: 0 }],
      phaseDeadline: { id: "dev", advance: 0 },
    }),
  );
  data.projects[0].freezeUntil = d(5);
  data.projects[0].phases = [
    { id: "dev", name: "开发", date: d(1), color: 0 },
    { id: "next", name: "手板", date: d(8), color: 1 },
  ];
  assert.throws(() => assign(data, ["a", "b"]), /技能/);
  data.people[0].skills = [{ name: "ui", level: 2 }];
  const grouped = assign(data, ["a", "b"]);
  const placed = moveStudio(grouped, "p", ["a", "b"], d(4), today);
  assert.deepEqual(
    tasks(placed).map((t) => t.start),
    [d(6), d(7)],
  );
  assert.throws(
    () => moveStudio(grouped, "p", ["a", "b"], d(7), today),
    /阶段|开发/,
  );
  assert.ok(tasks(grouped).every((t) => !t.start));
  const partial = assign(data, ["b"]);
  assert.throws(() => moveStudio(partial, "p", ["b"], d(7), today), /前置/);
});

test("已排分人保留日期与曲线，整批平移保留工作日间隔，允许预览超载", () => {
  const data = setup(
    task("a", { start: d(7), profile: [0.4, 0, 0.6] }),
    task("b", { start: d(12) }),
    task("c"),
  );
  data.calendar[d(9)] = true;
  data.projects[1].rootTasks = [
    task("taken", { owner: "zhou", start: d(8), days: 0.9 }),
  ];
  const grouped = assign(data, ["a", "b", "c"]);
  assert.deepEqual(studio(grouped).batches, [["a", "b"]]);
  assert.deepEqual(tasks(grouped)[2], { ...tasks(data)[2], owner: "zhou" });
  assert.deepEqual(tasks(grouped)[0], { ...tasks(data)[0], owner: "zhou" });
  const next = moveStudio(grouped, "p", ["a", "b"], d(8), today);
  assert.deepEqual(
    tasks(next).map((t) => t.start),
    [d(8), d(13), ""],
  );
  assert.deepEqual(tasks(next)[0].profile, [0.4, 0, 0.6]);
  assert.equal(
    studioRemaining(analyze(next), "zhou", d(8), data.calendar),
    -0.3,
  );
  assert.throws(
    () => moveStudio(grouped, "p", ["a"], d(8), today),
    /整批|完整/,
  );
  assert.throws(
    () => moveStudio(grouped, "p", ["a", "b"], d(4), d(5)),
    /历史|今天/,
  );
  const unavailable = structuredClone(data);
  unavailable.projects[1].rootTasks[0].start = d(7);
  assert.throws(() => assign(unavailable, ["a", "b"]), /冲突|人力/);
});

test("固定投入从批次中间单独抽出，可改派、调整日期与投入、退回待分配", () => {
  const data = setup(
    task("a"),
    task("b", {
      predecessors: [{ id: "a", lag: 0 }],
      profile: [0.2],
    }),
    task("c"),
  );
  const grouped = assign(data, ["a", "b", "c"]);
  const fixed = fixStudio(grouped, "p", "b", "zhou", d(4), d(8), 0.1, today);
  assert.deepEqual(studio(fixed).batches, []);
  assert.deepEqual(studio(fixed).order, ["a", "b", "c"]);
  for (const index of [0, 2])
    assert.deepEqual(tasks(fixed)[index], tasks(grouped)[index]);
  assert.deepEqual(studio(fixed).fixed, [
    { id: "b", from: d(4), to: d(8), rate: 0.1 },
  ]);
  assert.equal(tasks(fixed)[1].profile, undefined);
  assert.throws(() => moveStudio(fixed, "p", ["b"], d(8), today), /固定/);
  assert.throws(() => assign(fixed, ["b"]), /固定/);
  const changed = fixStudio(fixed, "p", "b", "lin", d(5), d(8), 0.15, today);
  assert.equal(tasks(changed)[1].days, 0.6);
  assert.equal(tasks(changed)[1].owner, "lin");
  assert.deepEqual(tasks(changed)[1].predecessors, tasks(data)[1].predecessors);
  const released = releaseStudio(changed, "p", ["b"], today);
  assert.equal(tasks(released)[1].owner, "");
  assert.equal(tasks(released)[1].start, "");
  assert.equal(tasks(released)[1].days, 0.6);
  assert.equal(studio(released).fixed.length, 0);
  const onlyC = releaseStudio(released, "p", ["a"], today);
  assert.deepEqual(studio(onlyC).batches, []);
  assert.deepEqual(
    tasks(onlyC).map((t) => t.owner),
    ["", "", "zhou"],
  );
  assert.deepEqual(tasks(onlyC)[2], tasks(grouped)[2]);
});

test("批量操作校验项目、任务、日期、保护与成员有效性", () => {
  const data = setup(task("a"));
  data.projects[1].rootTasks = [task("outside")];
  for (const ids of [[], ["outside"], ["a", "missing"], ["a", "a"]])
    assert.throws(() => assign(data, ids));
  assert.throws(() => assign(data, ["a"], "missing"), /成员|负责人/);
  const fixed = (a, b, rate) =>
    fixStudio(data, "p", "a", "zhou", a, b, rate, today);
  for (const args of [
    [d(9), d(10), 0.1],
    [d(4), d(8), 0.005],
    [d(4), d(8), 2],
    ["", d(7), 1],
  ])
    assert.throws(() => fixed(...args));
  for (const patch of [
    { locked: true },
    { actual: d(4) },
    { start: d(4) },
    { mode: "unknown", days: 0 },
    { delivery: { actual: d(4) } },
  ]) {
    const updated = setup(task("a", patch));
    assert.ok(studioBlocked(tasks(updated)[0], updated.projects[0], {}, d(5)));
    assert.throws(() => assignStudio(updated, "p", ["a"], "zhou", d(5)));
  }
  data.projects[0].freezeUntil = d(5);
  assert.throws(() => fixed(d(4), d(8), 1), /冻结/);
  assert.throws(
    () => fixStudio(data, "p", "a", "zhou", d(6), d(8), 1, d(7)),
    /历史|今天/,
  );
});

test("双阶段沿用准出与修复曲线，继承跨项目依赖，不能静默变成单阶段固定投入", () => {
  const data = setup();
  const delivery = {
    testDays: 2,
    unit: "work",
    strategy: "custom",
    repair: 0.2,
    profile: [0, 0.2],
  };
  data.projects[0].features = [
    {
      id: "feature",
      name: "车控",
      color: 0,
      predecessors: [{ id: "remote", lag: 0 }],
      tasks: [
        task("dev", { days: 1.2, delivery }),
        task("lab", {
          days: 0.6,
          predecessors: [{ id: "dev", lag: 0, gate: "release" }],
        }),
      ],
    },
  ];
  data.projects[1].rootTasks = [task("remote", { start: d(4), owner: "lin" })];
  const staged = assign(data, ["lab", "dev"]);
  assert.throws(
    () => fixStudio(staged, "p", "dev", "zhou", d(4), d(8), 0.1, today),
    /双阶段/,
  );
  const draft = moveStudio(staged, "p", ["dev", "lab"], d(4), today);
  const { items } = analyze(draft);
  assert.equal(items.get("dev").release, d(5));
  assert.equal(items.get("dev").end, d(7));
  assert.deepEqual(items.get("dev").repairSlots, [{ day: d(7), load: 0.2 }]);
  assert.deepEqual(items.get("dev").task.delivery, delivery);
  assert.equal(items.get("lab").start, d(6));
  assert.equal(data.projects[0].features[0].tasks[0].owner, "");
});

test("多段候选预估沿用前段准出、修复预留、汇总依赖和阶段截止，不改分人结果", () => {
  const data = setup();
  const [p, q] = data.projects;
  q.rootTasks = [task("external", { start: d(4), owner: "lin" })];
  q.phases = [
    { id: "cut", date: d(1), name: "研发", color: 0 },
    { id: "next", date: d(12), name: "验收", color: 1 },
  ];
  p.features = [
    {
      id: "group",
      name: "开发交付",
      color: 0,
      predecessors: [{ id: "external", lag: 0 }],
      tasks: [
        task("dev", {
          days: 1.2,
          delivery: {
            testDays: 2,
            unit: "work",
            strategy: "custom",
            repair: 0.2,
            profile: [0, 0.2],
          },
        }),
      ],
    },
    {
      id: "verify",
      name: "验证",
      color: 1,
      tasks: [
        task("gap"),
        task("lab", {
          days: 2,
          predecessors: [{ id: "dev", gate: "release", lag: 0 }],
        }),
        task("gap2"),
        task("end", {
          days: 1,
          predecessors: [{ id: "group", lag: 0 }],
          phaseDeadline: { id: "cut", advance: 0 },
        }),
      ],
    },
  ];
  const batches = [["dev"], ["lab"], ["end"]];
  const forecast = () =>
    previewAssignee(data, "p", batches.flat(), "zhou", today);
  const candidate = forecast();
  const snapshot = structuredClone(candidate.data);
  const next = candidate.forecast(batches);
  let applied = candidate.data;
  for (const batch of batches) {
    const [row] = next(d(4));
    applied = moveStudio(applied, "p", batch, d(4), today);
    const saved = analyze(applied).items.get(batch[0]);
    assert.deepEqual(
      [row.start, row.end, row.profile],
      [saved.task.start, saved.end, saved.task.profile],
    );
  }
  const items = analyze(applied).items;
  assert.equal(items.get("lab").start, d(6));
  assert.equal(items.get("lab").end, d(8));
  assert.equal(items.get("end").end, d(11));
  assert.deepEqual(candidate.data, snapshot);
  assert.deepEqual(applied.projects[1], q);
  q.phases[1].date = d(11);
  const blocked = forecast().forecast(batches);
  blocked(d(4));
  blocked(d(4));
  assert.throws(() => blocked(d(4)), /end.*阶段/);
});

test("未排的整个批次没有可用人力时不截断，日历末端不能部分移动", () => {
  const data = setup(task("a"), task("b"));
  data.people[0].rate = 0;
  const staged = assign(data, ["a", "b"]);
  assert.throws(() => moveStudio(staged, "p", ["a", "b"], d(4), today), /人力/);
  const placed = moveStudio(
    assign(staged, ["a", "b"], "lin"),
    "p",
    ["a", "b"],
    d(4),
    today,
  );
  const snapshot = structuredClone(placed);
  assert.throws(
    () => moveStudio(placed, "p", ["a", "b"], "2099-12-31", today),
    /范围|日期/,
  );
  assert.deepEqual(placed, snapshot);
  assert.equal(tasks(staged)[0].owner, "zhou");
});
