import test from "node:test";
import assert from "node:assert/strict";
import {
  assertDependencies,
  dependencyRisks,
  earliestStart,
  previewCascade,
  remapPredecessor,
} from "../src/domain/dependencies.ts";

const day = (n) => "2027-01-" + String(n).padStart(2, "0");
const edge = (id, lag = 0) => ({ id, lag });
const leaf = (id, d, days, predecessors = []) => ({
  id,
  name: id,
  start: d ? day(d) : "",
  owner: id,
  days,
  rate: 1,
  predecessors,
});
function sample() {
  return {
    id: "p",
    name: "项目",
    from: day(1),
    to: day(29),
    rootTasks: [leaf("a", 4, 1)],
    marks: [{ id: "release", name: "发布", date: day(10) }],
    features: [
      {
        id: "summary",
        tasks: [
          {
            ...leaf("d", 8, 1, [edge("b"), edge("c")]),
            milestoneId: "release",
          },
          leaf("b", 5, 3, [edge("a")]),
          leaf("c", 5, 1, [edge("a")]),
        ],
      },
    ],
  };
}
const options = {
  today: day(1),
  edit: true,
  root: "a",
  delay: 3,
  avoid: false,
};
const data = (p) => ({
  people: ["a", "b", "c", "d"].map((id) => ({ id, windows: [], rate: 1 })),
  calendar: {},
  projects: [p],
});

test("rejects malformed edges, duplicates, indirect summary cycles, direct cycles and unknown milestones", () => {
  for (const edges of [
    [null],
    [edge("a")],
    [edge("summary")],
    [edge("other")],
    [edge("d")],
    [edge("d", -1)],
    [edge("d", 366)],
    [edge("d", 0.2)],
  ]) {
    const p = sample();
    p.rootTasks[0].predecessors = edges;
    assert.throws(() => assertDependencies(p), /前置|循环/);
  }
  const p = sample(),
    [d, b] = p.features[0].tasks;
  b.predecessors = [edge("a"), edge("a", 2)];
  assert.throws(() => assertDependencies(p), /重复/);
  b.predecessors.pop();
  d.milestoneId = "other";
  assert.throws(() => assertDependencies(p), /里程碑/);
  delete d.milestoneId;
  remapPredecessor(p, "a", ["a1", "a2"]);
  p.rootTasks = [leaf("a1", 4, 1), leaf("a2", 4, 1)];
  assertDependencies(p);
  assert.deepEqual(b.predecessors, [edge("a1"), edge("a2")]);
});

test("reverse sweep through a parallel join accounts for lag, rest day target and custom workdays", () => {
  const p = sample();
  const r = dependencyRisks(p, {});
  assert.deepEqual(
    [...["a", "b", "c", "d"]].map((id) => r.get(id).slack),
    [0, 0, 2, 0],
  );
  assert.equal(r.get("a").status, "关键");
  assert.equal(r.get("c").status, "临近风险");
  assert.equal(r.get("d").latest, day(8));
  assert.equal(earliestStart(p, "new", {}), "");
  p.features[0].tasks[0].predecessors[0].lag = 1;
  const cal = { [day(8)]: false, [day(9)]: true };
  assert.equal(earliestStart(p, "d", cal), day(11));
  assert.equal(dependencyRisks(p, cal).get("a").slack, -1);
  p.features[0].tasks[1].actual = day(5);
  assert.equal(earliestStart(p, "d", cal), day(7));
  p.rootTasks[0].start = "";
  assert.equal(earliestStart(p, "d", cal), null);
  assert.equal(dependencyRisks(p, cal).get("d").status, "待排期");
});

test("a three-day slip propagates once through the longest branch, preserving dates and profiles in source", () => {
  const p = sample(),
    before = structuredClone(p);
  const preview = previewCascade(data(p), p, options);
  assert.equal(preview.changes.size, 4);
  assert.equal(preview.changes.get("d"), day(13));
  assert.equal(preview.rows.get("d").dependencyDays, 3);
  assert.equal(preview.rows.get("d").slack, -3);
  assert.deepEqual(p, before);
  p.features[0].tasks[2].start = day(7);
  const within = previewCascade(data(p), p, { ...options, delay: 1 });
  assert.ok(!within.changes.has("c"));
  assert.equal(within.changes.get("d"), day(11));
});

test("a leading pause keeps the effective start legal; unresolved and locked work cannot move", () => {
  const p = sample();
  const [d, b] = p.features[0].tasks;
  b.start = day(4);
  b.profile = [0];
  assert.equal(dependencyRisks(p, {}).get("b").violation, 0);
  p.rootTasks[0].start = day(5);
  assert.equal(dependencyRisks(p, {}).get("b").violation, 1);
  assert.equal(earliestStart(p, "d", {}), day(11));
  const fix = previewCascade(data(p), p, { ...options, root: "", delay: 0 });
  assert.equal(fix.changes.get("b"), day(5));
  assert.equal(fix.changes.get("d"), day(11));
  d.locked = true;
  assert.match(
    previewCascade(data(p), p, options).rows.get("d").blocked,
    /锁定/,
  );
  delete d.locked;
  b.actual = day(5);
  assert.match(
    previewCascade(data(p), p, options).rows.get("b").blocked,
    /完成/,
  );
  delete b.actual;
  p.freezeUntil = day(5);
  assert.match(
    previewCascade(data(p), p, options).rows.get("a").blocked,
    /冻结/,
  );
  delete p.freezeUntil;
  for (const o of [{ today: day(6) }, { edit: false }])
    assert.equal(
      previewCascade(data(p), p, { ...options, ...o }).changes.has("a"),
      false,
    );
  b.start = "";
  assert.match(
    previewCascade(data(p), p, options).rows.get("d").blocked,
    /前置排期不完整/,
  );
});

test("cross-project resource waits and dependency waits are distinct; moved work reserves its new capacity", () => {
  const p = sample(),
    all = data(p);
  const other = {
    ...p,
    id: "q",
    name: "外部项目",
    features: [],
    rootTasks: [{ ...leaf("e", 8, 1), owner: "b" }],
  };
  all.projects.push(other);
  const result = previewCascade(all, p, { ...options, avoid: true });
  assert.equal(result.rows.get("b").dependencyDays, 3);
  assert.equal(result.rows.get("b").resourceDays, 1);
  assert.match(result.rows.get("b").wait, /外部项目/);
  assert.equal(result.changes.get("d"), day(14));
  p.features[0].tasks[2].owner = "b";
  assert.equal(
    previewCascade(all, p, { ...options, avoid: true }).changes.get("c"),
    day(14),
  );
});

test("very long chains validate without recursion or overwriting unknown milestones", () => {
  const p = sample();
  p.features = [];
  p.rootTasks = Array.from({ length: 8000 }, (_, i) =>
    leaf(String(i), 4, 1, i ? [edge(String(i - 1))] : []),
  );
  assertDependencies(p);
  p.rootTasks[0].predecessors = [edge("7999")];
  assert.throws(() => assertDependencies(p), /循环/);
});

test("dependency forecasts stop at the supported calendar boundary", () => {
  const p = sample();
  p.rootTasks[0].start = "2099-12-31";
  assert.equal(earliestStart(p, "b", {}), null);
  const beyond = previewCascade(data(p), p, options);
  assert.equal(beyond.changes.size, 0);
  assert.match(beyond.rows.get("a").blocked, /超出/);
  assert.equal(beyond.rows.get("d").projected, "");
  p.marks[0].date = "2000-01-01";
  assert.equal(dependencyRisks(p, {}).get("a").latest, "");
});

test("a moved successor releases its old booking before its predecessor searches for capacity", () => {
  const p = sample();
  p.features[0].tasks[1].owner = "a";
  const result = previewCascade(data(p), p, {
    ...options,
    delay: 1,
    avoid: true,
  });
  assert.equal(result.changes.get("a"), day(5));
  assert.equal(result.changes.get("b"), day(6));
  assert.equal(result.changes.get("d"), day(11));
  assert.equal(result.rows.get("a").resourceDays, 0);
});

test("scoping to a single leaf cannot bypass unresolved upstream work", () => {
  const p = sample();
  p.rootTasks[0].start = "";
  const result = previewCascade(data(p), p, { ...options, root: "d" });
  assert.match(result.rows.get("d").blocked, /前置排期不完整/);
  assert.equal(result.changes.size, 0);
});

test("自然日测试与修复均须在截止前完成，最晚开工不能越过准出上限", () => {
  function risks(to, tasks) {
    return dependencyRisks(
      { ...sample(), features: [], to: day(to), rootTasks: tasks },
      {},
    );
  }
  for (const [strategy, testDays, profile, latest] of [
    ["parallel", 7, undefined, 7],
    ["custom", 1, [0, 0, 1], 11],
  ]) {
    const b = {
      ...leaf("b", 8, 2, [edge("a")]),
      delivery: { unit: "calendar", strategy, repair: 1, testDays, profile },
    };
    const a = risks(15, [leaf("a", 7, 1), b]).get("a");
    assert.equal(a.latest, day(latest));
    if (latest === 7) assert.equal(a.slack, 0);
  }
  const delivery = {
    unit: "calendar",
    strategy: "after",
    repair: 1,
    testDays: 1,
  };
  const b = { ...leaf("b", 21, 2, [edge("a")]), delivery };
  const c = leaf("c", 25, 1, [{ ...edge("b", 1), gate: "release" }]);
  assert.equal(risks(25, [leaf("a", 20, 1), b, c]).get("a").latest, day(20));
  for (const type of ["FF", "SF"]) {
    const target = {
      ...b,
      delivery: { ...delivery, repair: 0 },
      predecessors: [{ ...edge("a"), type }],
    };
    const rows = risks(25, [leaf("a", 22, 1), target]);
    assert.equal(rows.get("a").latest, day(22));
    assert.equal(rows.get("b").latest, day(23));
  }
});
