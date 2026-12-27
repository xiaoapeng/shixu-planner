import test from "node:test";
import assert from "node:assert/strict";
import {
  analyze,
  baselineCandidates,
  bounds,
  completion,
  coordinate,
  deliveryDates,
  duration,
  fitCapacity,
  key,
  nextAvailable,
  overloads,
  projectEffort,
  schedule,
} from "../src/domain/plan.ts";
import { delivery } from "../src/domain/timeline.ts";
import { groupSchedule, previewCascade } from "../src/domain/dependencies.ts";
import { recommend } from "../src/domain/staffing.ts";
import { trial } from "../src/domain/scenarios.ts";
import { shiftSubtree, splitNode } from "../src/domain/tree.ts";
import { makeLeaf, splitEffort } from "../src/domain/treeActions.ts";

const day = (n) => "2027-01-" + String(n).padStart(2, "0");
const task = (id, n, attrs) => ({
  id,
  name: id,
  owner: "",
  start: n ? day(n) : "",
  rate: 1,
  days: 1,
  ...attrs,
});
const event = (id, n, attrs) =>
  task(id, n, { mode: "event", days: 0, ...attrs });
const wait = (id, n, waitUnit, attrs) =>
  task(id, n, {
    mode: "wait",
    days: 0,
    waitDays: 3,
    waitUnit,
    ...attrs,
  });
const edge = (id, type = "FS") => [{ id, type, lag: 0 }];
const options = { root: "", edit: true, today: day(1), delay: 0, avoid: true };
function fixture(...tasks) {
  const p = {
    id: "project",
    name: "项目",
    phases: [],
    marks: [],
    from: day(4),
    to: day(29),
    features: [{ id: "f", name: "分支", color: 0, tasks }],
  };
  const data = {
    projects: [p],
    calendar: {},
    people: [{ id: "dev", name: "甲", role: "研发", rate: 1, windows: [] }],
  };
  return { data, p };
}

test("未指派工作保留百分之一人日和暂停日，参与交期、依赖，不产生占用或虚假超载", () => {
  const t = task("a", 8, { profile: [0], days: 0.01, role: "研发" });
  const { data } = fixture(t, event("b", 12, { predecessors: edge("a") }));
  const m = analyze(data),
    a = m.items.get("a");
  assert.equal(duration(t), 2);
  assert.equal(a.end, day(11));
  assert.deepEqual(overloads(t, m, a.slots), []);
  assert.equal(m.cells.size, 0);
  assert.equal(m.conflicts.length, 0);
  const list = [...m.items.values()];
  assert.equal(projectEffort(list).pending.days, 0.01);
  assert.equal(completion(list), day(12));
  assert.equal(deliveryDates(list, {}).due, day(12));
  assert.equal(delivery([a], false, day(4)).label, "待分配");
  const { dates, rows } = groupSchedule(data);
  assert.equal(dates.get("f").first, day(11));
  assert.equal(rows.get("b").minStart, day(12));
  assert.equal(rows.get("b").violation, 0);
});

test("事件、自然日和工作日等待均含首日，休息日与补班分开计算，越界不推断交期", () => {
  const cal = { [day(11)]: false };
  for (const [t, first, end] of [
    [event("e", 9), 9, 9],
    [wait("n", 9, "calendar"), 9, 11],
    [wait("w", 9, "work"), 12, 14],
    [wait("x", 8, "work"), 8, 13],
  ]) {
    const s = schedule(t, cal);
    assert.deepEqual([s.start, s.end], [day(first), day(end)]);
    assert.equal(duration(t), t.waitDays ?? 1);
    assert.deepEqual(s.slots, []);
    assert.deepEqual(s.timeline, []);
  }
  assert.equal(schedule(wait("w", 8, "work"), { [day(9)]: true }).end, day(11));
  for (const unit of ["calendar", "work"])
    assert.equal(
      schedule(wait("w", 8, unit, { start: "2099-12-31" }), {}).end,
      "",
    );
});

test("待估算不推断开工和交期，阻断下游，汇总保留基线", () => {
  const a = task("a", 0, { mode: "unknown", days: 0, baseline: day(7) });
  const { data } = fixture(a, event("b", 6, { predecessors: edge("a") }));
  const m = analyze(data);
  assert.equal(delivery([m.items.get("a")], false, day(4)).label, "待估算");
  assert.equal(deliveryDates([m.items.get("a")], {}).baseline, day(7));
  assert.equal(groupSchedule(data).dates.get("f").due, "");
  const { rows } = groupSchedule(data);
  assert.equal(rows.get("a").status, "待估算");
  assert.equal(rows.get("a").earliest, null);
  assert.equal(rows.get("b").earliest, null);
  assert.equal(rows.get("b").projected, "");
});

test("跨周末的四类依赖按各自时长顺延，未指派和零人日任务均跳过容量搜索", () => {
  for (const [type, first, end, next] of [
    ["FS", 11, 13, 14],
    ["SS", 8, 10, 11],
    ["FF", 8, 10, 11],
    ["SF", 6, 8, 11],
  ]) {
    const a = wait("a", 8, "calendar");
    const b = wait("b", 4, "calendar", { predecessors: edge("a", type) });
    const { data, p } = fixture(
      a,
      b,
      task("c", 4, { predecessors: edge("b") }),
    );
    const { rows, changes } = previewCascade(data, p, options);
    assert.equal(rows.get("b").earliest, day(first), type);
    assert.equal(changes.get("b"), day(first), type);
    assert.equal(rows.get("b").projected, day(end), type);
    assert.equal(changes.get("c"), day(next));
    assert.equal(rows.get("c").resourceDays, 0);
    assert.equal(rows.get("c").blocked, "");
  }
});

test("自然日事件可在周末承接 FF，倒推时保留完整等待时长", () => {
  const { data, p } = fixture(
    wait("a", 8, "calendar"),
    event("b", 8, { predecessors: edge("a", "FF") }),
    task("c", 11, { predecessors: edge("b") }),
  );
  p.to = day(11);
  const { changes, rows } = previewCascade(data, p, options);
  assert.equal(changes.get("b"), day(10));
  assert.equal(rows.get("a").latest, day(10));
  assert.equal(rows.get("b").latest, day(10));
  assert.equal(rows.get("c").violation, 0);
});

test("继承、合并、批量平移与百分之一人日拆分保持角色和排期", () => {
  const a = task("a", 9, { days: 0.02, role: "研发" });
  const b = wait("b", 9, "calendar");
  const { p } = fixture(a, b);
  const child = splitNode(p, "b", "child").tasks[0];
  assert.equal(child.mode, "wait");
  makeLeaf(p, "b", 1);
  assert.equal(shiftSubtree(p, "f", 1, {}), 2);
  assert.equal(a.start, day(12));
  const merged = p.features[0].tasks.find((t) => t.id === "b");
  assert.equal(merged.start, day(11));
  assert.equal(merged.waitDays, 3);
  const { tasks } = splitEffort(p, "a", ["x", "y"], 0.01, {});
  for (const t of tasks)
    assert.deepEqual([t.days, t.role, t.start], [0.01, "研发", day(12)]);
});

test("人选优先匹配角色，微量任务可避让，公共投入固定并计入冲突和人员余量", () => {
  const a = task("a", 4, { days: 0.01, owner: "dev", role: "研发" });
  const { data, p } = fixture(a);
  data.people.unshift({ ...data.people[0], id: "qa", role: "测试" });
  p.overheads = [
    {
      id: "meeting",
      name: "会议",
      owner: "dev",
      mode: "rate",
      scope: "custom",
      from: day(4),
      to: day(4),
      rate: 1,
    },
  ];
  const m = analyze(data),
    meeting = m.items.get("meeting");
  assert.equal(meeting.task.locked, true);
  assert.equal(m.cells.get(key("dev", day(4))).used, 1.01);
  assert.equal(m.conflicts.length, 1);
  assert.deepEqual(baselineCandidates([...m.items.values()]), [
    m.items.get("a"),
  ]);
  assert.equal(fitCapacity(meeting.task, m, {}), null);
  assert.equal(coordinate("dev", ["meeting"], m, {}), null);
  assert.equal(nextAvailable(meeting.task, m, {}), "");
  assert.ok(trial(data, m, "dev", ["meeting"], day(1)).error);
  assert.equal(fitCapacity(a, m, {}).end, day(5));
  assert.equal(nextAvailable(a, m, {}), day(5));
  assert.equal(trial(data, m, "dev", ["a"], day(1)).remaining, 0);
  const opts = { today: day(1), from: day(4), target: day(7) };
  assert.ok(recommend(data, m, p, meeting.task, opts).blocked);
  const { candidates } = recommend(data, m, p, a, opts);
  assert.equal(candidates[0].person.id, "dev");
  assert.equal(candidates[0].earliest.end, day(5));
  assert.equal(candidates[1].earliest.end, day(4));
});

test("试排不改事件或等待日期，联动未指派工作只增加前导暂停并保留原投入", async () => {
  const { assertPublishedChange } = await import("../src/domain/scenarios.ts");
  for (const next of [
    wait("b", 5, "work"),
    event("b", 5),
    task("b", 5, { profile: [0.5] }),
  ]) {
    next.predecessors = edge("a");
    const { data } = fixture(
      task("a", 4, { owner: "dev" }),
      task("fixed", 4, { owner: "dev", locked: true }),
      next,
    );
    const m = analyze(data);
    const r = trial(data, m, "dev", ["a"], day(1), "", "", {});
    if (next.mode) {
      assert.match(r.error, /试排.*事件.*等待/);
      assert.equal(r.data, data);
    } else {
      assert.equal(r.error, "");
      assert.deepEqual(r.model.items.get("b").task.profile, [0, 0.5]);
      assert.equal(r.model.items.get("b").end, day(7));
      assert.equal(r.model.cells.size, 2);
      assertPublishedChange(data, r.data, day(1));
    }
  }
});

test("有人负责的零投入项也不能协调、自动避让或占用工作日，顺延时不被满载阻挡", () => {
  const a = event("e", 4, { owner: "dev" });
  const w = wait("w", 4, "work", { owner: "dev", predecessors: edge("e") });
  const { data, p } = fixture(
    a,
    w,
    task("fixed", 4, { owner: "dev", days: 10 }),
  );
  const m = analyze(data);
  for (const t of [a, w]) {
    assert.equal(coordinate("dev", [t.id], m, {}), null);
    assert.equal(fitCapacity(t, m, {}), null);
    assert.equal(nextAvailable(t, m, {}), "");
    assert.ok(trial(data, m, "dev", [t.id], day(1)).error);
  }
  assert.equal(m.conflicts.length, 0);
  const result = previewCascade(data, p, { ...options, root: "e", delay: 1 });
  assert.equal(result.changes.get("e"), day(5));
  assert.equal(result.changes.get("w"), day(6));
  assert.equal(result.rows.get("w").projected, day(8));
  assert.equal(result.rows.get("w").resourceDays, 0);
});

test("试排和交付风险只移动普通项，公共投入的预约跨项目保留", () => {
  const { data, p } = fixture(task("a", 4, { owner: "dev" }));
  const q = {
    ...p,
    id: "q",
    features: [],
    overheads: [
      {
        id: "meeting",
        name: "会议",
        owner: "dev",
        mode: "rate",
        scope: "custom",
        from: day(5),
        to: day(5),
        rate: 1,
      },
    ],
  };
  data.projects.push(q);
  const result = previewCascade(data, p, { ...options, root: "a", delay: 1 });
  assert.equal(result.changes.get("a"), day(6));
  assert.equal(result.changes.size, 1);
  assert.match(result.rows.get("a").wait, /会议/);
  assert.equal(result.rows.get("a").resourceDays, 1);
  assert.equal(result.rows.has("meeting"), false);
});

test("未分配的拟投入不占用历史容量，推荐仍可从今天起安排新负责人", () => {
  const a = task("a", 4, { days: 2 });
  const { data, p } = fixture(a);
  const m = analyze(data);
  const offer = recommend(data, m, p, a, {
    today: day(6),
    from: day(4),
    target: day(7),
  });
  assert.equal(offer.fixed, 0);
  assert.equal(offer.candidates[0].latest.start, day(6));
  const assigned = { ...a, owner: "dev" };
  const fit = fitCapacity(assigned, m, {}, { protect: day(5), first: day(6) });
  assert.equal(fit.end, day(7));
});

test("全局时间轴覆盖自定义公共投入起止日，包括休息日边界", () => {
  const { data, p } = fixture();
  p.overheads = [
    {
      id: "outside",
      name: "例会",
      owner: "dev",
      scope: "custom",
      from: day(2),
      to: day(31),
      mode: "rate",
      rate: 0.1,
    },
  ];
  assert.deepEqual(bounds(p, analyze(data)), { start: day(2), end: day(31) });
});

test("周末交期顺延加重已有自然日依赖时仍须提示和联动", async () => {
  const { dependencyWarnings, reviewCascade } = await import(
    "../src/domain/dependencies.ts"
  );
  const { data } = fixture(
    event("a", 9),
    event("b", 8, { predecessors: edge("a", "FF") }),
  );
  const draft = structuredClone(data);
  draft.projects[0].features[0].tasks[0].start = day(10);
  assert.equal(dependencyWarnings(data, draft).length, 1);
  const impact = reviewCascade(data, draft, day(1), true);
  assert.equal(impact.changes.get("b"), day(10));
});

test("试排发布拒绝直接改写未分配工作的拟投入曲线", async () => {
  const { assertPublishedChange } = await import("../src/domain/scenarios.ts");
  const { data } = fixture(task("a", 4, { days: 2 }));
  for (const profile of [[0.5, 0.5], [0]]) {
    const draft = structuredClone(data);
    draft.projects[0].features[0].tasks[0].profile = profile;
    assert.throws(() => assertPublishedChange(data, draft, day(1)), /未分配/);
  }
});
