import test from "node:test";
import assert from "node:assert/strict";
import { sample } from "../src/domain/sample.ts";
import { analyze } from "../src/domain/plan.ts";
import {
  assertPublishedChange,
  trial,
  recommend,
} from "../src/domain/scenarios.ts";
import { splitEffort, makeLeaf } from "../src/domain/treeActions.ts";
const now = "2026-12-27";
test("同版本 A/B/C、原计划、指定交期缺口", () => {
  const data = sample(),
    before = structuredClone(data),
    m = analyze(data);
  for (const [ids, ends, gap] of [
    [["at1", "dt0"], [14, 20, 18, 12], 1],
    [["et0", "ft0"], [11, 15, 22, 18], 0],
    [["at1", "et0"], [12, 15, 25, 12], 0.5],
  ]) {
    const t = trial(data, m, "p2", ids, now, "at1", "2027-01-11");
    assert.equal(t.error, "");
    assert.deepEqual(
      ["at1", "dt0", "et0", "ft0"].map((id) =>
        Number(t.model.items.get(id).end.slice(-2)),
      ),
      ends,
    );
    assert.equal(t.remaining, 0);
    assert.equal(t.model.conflicts.length, 4);
    assert.equal(t.gap, gap);
    assertPublishedChange(data, t.data, now);
  }
  assert.deepEqual(data, before);
  const choice = recommend(
    data,
    m,
    "p2",
    ["at1", "dt0", "et0", "ft0"],
    now,
    "保交期",
    "at1",
    "2027-01-11",
  );
  assert.equal(choice.gap, 0);
  assert.equal(choice.remaining, 0);
});
test("发布保留历史与部分冻结的投入，不接受伪造、锁定和空变更", () => {
  const data = sample(),
    m = analyze(data),
    i = m.items.get("at1");
  const forged = trial(data, m, "p2", ["at1", "dt0"], now).data;
  assert.throws(() => assertPublishedChange(data, data, now));
  assert.throws(() => assertPublishedChange(data, forged, "2027-01-13"));
  const fake = structuredClone(forged);
  fake.people[0].name = "更名";
  assert.throws(() => assertPublishedChange(data, fake, now));
  i.project.freezeUntil = "2027-01-11";
  const t = trial(data, m, "p2", ["dt0"], now);
  assert.deepEqual(t.model.items.get("at1").slots, i.slots);
  assert.ok(t.remaining > 0);
  assertPublishedChange(data, t.data, now);
  i.task.locked = true;
  const f = structuredClone(data);
  analyze(f).items.get("at1").task.profile = [0];
  assert.throws(() => assertPublishedChange(data, f, now));
});
test("拆分、合并时下游始终依赖原编号，新增子项自动参与", () => {
  const d = sample(),
    m = analyze(d),
    p = d.projects[0],
    t = m.items.get("dt0").task;
  t.predecessors = [{ id: "at1", lag: 1 }];
  splitEffort(p, "at1", ["x", "y"], 2, d.calendar);
  assert.deepEqual(
    t.predecessors.map((x) => x.id),
    ["at1"],
  );
  p.features.find((f) => f.id === "at1").tasks.pop();
  assert.equal(t.predecessors[0].lag, 1);
  makeLeaf(p, "at1", 1);
  assert.deepEqual(t.predecessors, [{ id: "at1", lag: 1 }]);
});
test("跨项目冻结先占住容量，无法挪动的工作不会被其他方案抢占", () => {
  const d = sample(),
    m = analyze(d),
    original = m.items.get("et0");
  original.project.freezeUntil = "2027-01-12";
  const t = trial(d, m, "p2", ["at1", "et0"], now);
  assert.equal(t.error, "");
  assert.equal(t.remaining, 0);
  assert.deepEqual(
    t.model.items.get("et0").slots.filter((x) => x.day <= "2027-01-12"),
    original.slots.filter((x) => x.day <= "2027-01-12"),
  );
  assertPublishedChange(d, t.data, now);
});
test("自动避让保留已投入部分、等待前置完成，锁定后不可自动调整", async () => {
  const { fitCapacity, schedule } = await import("../src/domain/plan.ts");
  const d = sample(),
    m = analyze(d),
    i = m.items.get("et0");
  const fit = fitCapacity(i.task, m, d.calendar, {
    first: "2027-01-15",
    protect: "2027-01-11",
  });
  const next = schedule({ ...i.task, profile: fit.profile }, d.calendar);
  assert.deepEqual(
    next.slots.filter((x) => x.day < "2027-01-15"),
    i.slots.filter((x) => x.day <= "2027-01-11"),
  );
  assert.equal(fitCapacity({ ...i.task, locked: true }, m, d.calendar), null);
});

test("相同超载下优先保护批准交期，按快照日历评估准出和交付，手填日期不参与", () => {
  const data = sample(),
    project = data.projects[0];
  data.projects = [project];
  project.features = [];
  project.rootTasks = ["slow", "urgent"].map((id) => ({
    id,
    name: id,
    owner: "p2",
    start: "2027-01-04",
    rate: 1,
    days: 1,
    baseline: id === "slow" ? "2027-01-04" : "2027-02-28",
  }));
  project.review = { original: 1, baseline: 2 };
  const old = structuredClone(data),
    model = analyze(data);
  const snapshot = (revision, deadline, calendar = {}) => ({
    revision,
    calendar,
    nodes: {
      [deadline]: {
        due: "2027-01-04",
        release: "",
        source: deadline,
        relation: "same",
      },
    },
  });
  const baselines = {
    alpha: { original: snapshot(1, "slow"), approved: snapshot(2, "urgent") },
  };
  const run = (strategy, map = baselines, target = "", date = "") =>
    recommend(
      data,
      model,
      "p2",
      ["slow", "urgent"],
      now,
      strategy,
      target,
      date,
      undefined,
      map,
    );
  for (const strategy of ["少延期", "保交期"]) {
    const best = run(strategy);
    assert.equal(best.remaining, 0);
    assert.equal(best.model.items.get("urgent").end, "2027-01-04");
    assert.equal(best.model.items.get("slow").end, "2027-01-05");
    assert.equal(best.breachDays, 0);
    assertPublishedChange(data, best.data, now);
  }
  const manual = run("保交期", baselines, "slow", "2027-01-04");
  assert.equal(manual.model.items.get("slow").end, "2027-01-04");
  assert.equal(manual.breachDays, 1);
  assert.equal(manual.breaches, 1);
  assert.deepEqual(data, old);
  baselines.alpha.approved.calendar["2027-01-05"] = false;
  const rest = run("保交期", baselines, "slow", "2027-01-04");
  assert.equal(rest.breachDays, 0);
  assert.equal(rest.breaches, 0);
  assert.equal(run("保交期", {}, "slow", "2027-01-04").breaches, 0);
});

test("同源拆分分别依据实际准出和交付汇总，只统计试排新增加的延期", () => {
  const data = sample(),
    project = data.projects[0];
  data.projects = [project];
  project.review = { original: 1 };
  project.features = [];
  const delivery = { repair: 0, testDays: 1, unit: "work", strategy: "after" };
  const task = { owner: "p2", start: "2027-01-04", rate: 1, days: 1 };
  const sibling = {
    ...task,
    id: "sibling",
    name: "已准出",
    owner: "p1",
    delivery: { ...delivery, actual: "2027-01-06" },
    actual: "2027-01-07",
  };
  project.rootTasks = [
    { ...task, id: "first", name: "先做" },
    { ...task, id: "later", name: "后做", delivery },
    sibling,
  ];
  const promise = {
    source: "shared",
    relation: "split",
    due: "2027-01-05",
    release: "2027-01-04",
  };
  const original = {
    revision: 1,
    calendar: {},
    nodes: { sibling: promise, later: promise },
  };
  function impact() {
    const result = trial(
      data,
      analyze(data),
      "p2",
      ["first", "later"],
      now,
      "",
      "",
      undefined,
      {
        alpha: { original },
      },
    );
    assert.equal(result.error, "");
    assert.equal(result.model.items.get("later").release, "2027-01-05");
    assert.equal(result.model.items.get("later").end, "2027-01-06");
    return [result.breaches, result.breachDays];
  }
  assert.deepEqual(impact(), [0, 0]);
  sibling.delivery.actual = "2027-01-04";
  assert.deepEqual(impact(), [1, 1]);
  delete sibling.actual;
  sibling.delivery.actual = "2027-01-05";
  assert.deepEqual(impact(), [1, 1]);
  sibling.start = "2027-01-08";
  sibling.delivery.actual = "2027-01-04";
  sibling.actual = "2027-01-05";
  assert.deepEqual(impact(), [2, 2]);
});
