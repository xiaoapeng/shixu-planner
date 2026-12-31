import test from "node:test";
import assert from "node:assert/strict";
import { reviewProject, trend } from "../src/domain/retrospective.ts";
import { resourceReport } from "../src/domain/resourceReport.ts";
import { analyze, compareDue, dueComparator } from "../src/domain/plan.ts";
const task = {
  id: "a",
  name: "接口",
  owner: "",
  days: 5,
  rate: 1,
  start: "2026-03-02",
  delivery: { repair: 2, testDays: 4, unit: "work", strategy: "parallel" },
};
const p = {
  id: "p",
  name: "车联",
  from: "2026-03-02",
  to: "2026-03-13",
  phases: [],
  marks: [],
  features: [],
  rootTasks: [task],
  overheads: [
    {
      id: "b",
      owner: "",
      name: "看护",
      mode: "fixed",
      scope: "project",
      days: 1.5,
    },
  ],
};
const data = { people: [], projects: [p], calendar: {} };
const log = (stage, days, id = "a") => ({
  project: "p",
  task: id,
  title: id,
  person: "r",
  day: "2026-03-10",
  stage,
  days,
  at: 1,
  by: "a",
});
test("复盘 · 研发两段与公共投入只计一次，缺报不认节省，双进度分别汇总", () => {
  const m = analyze(data);
  const report = resourceReport([...m.items.values()], p, m, {});
  assert.equal(report.months[0].type.get("问题修复").days, 2);
  assert.equal(report.months[0].type.get("开发与联调").days, 3);
  const r = reviewProject(data, "p", [log("development", 2)], data);
  assert.equal(r.current.days, 6.5);
  assert.equal(r.actual, 2);
  assert.equal(r.variance, null);
  assert.equal(r.missing, 2);
  assert.equal(r.deliveryDelta, null);
  assert.equal(r.release.done, 0);
  const partial = structuredClone(data);
  partial.projects[0].rootTasks[0].delivery.actual = "2026-03-04";
  const a = reviewProject(partial, "p", [], data);
  assert.equal(a.release.done, 1);
  assert.equal(a.delivered.done, 0);
  assert.equal(a.actual, null);
});
test("复盘 · 旧版本日历、补录零修复、删除后沉没投入和工作日差", () => {
  const entries = [
    log("development", 2),
    log("repair", 0),
    log("overhead", 1, "b"),
    log("development", 0.5, "removed"),
    { ...log("repair", 9), project: "q" },
  ];
  const base = structuredClone(data);
  base.calendar["2026-03-12"] = false;
  const current = structuredClone(data);
  const proj = current.projects[0];
  proj.review = { actual: "2026-03-11" };
  proj.rootTasks[0].delivery.actual = "2026-03-04";
  proj.rootTasks[0].actual = "2026-03-10";
  const r = reviewProject(current, "p", entries, base);
  assert.equal(r.actual, 3.5);
  assert.equal(r.missing, 0);
  assert.equal(r.deliveryDelta, -1);
  assert.equal(r.variance, -3);
  assert.equal(r.delivered.done, 1);
  assert.equal(r.stages.find((s) => s.key === "repair").actual, 0);
  assert.deepEqual(trend(r, "month", true).at(-1), {
    date: "2026-03",
    base: 6.5,
    current: 6.5,
    actual: 3.5,
  });
  assert.equal(
    trend(r, "week", false).reduce((v, row) => v + row.current, 0),
    6.5,
  );
});
test("复盘 · 变更范围按编号核对，已删除投入和新增项不能互相抵销", () => {
  const now = structuredClone(data);
  now.projects[0].rootTasks[0].id = "new";
  const r = reviewProject(now, "p", [log("development", 1)], data);
  assert.equal(r.added, 5);
  assert.equal(r.removed, 5);
  assert.equal(r.outside, 1);
  assert.equal(r.rows.find((row) => row.id === "a").actual, 1);
  assert.equal(r.rows.find((row) => row.id === "new").actual, null);
});
test("完工估算 · 本人反馈优先，其余逐阶段扣减已投入，已移出成本不丢失", () => {
  const entries = [
    log("development", 4),
    log("overhead", 1, "b"),
    log("repair", 0.25),
    log("development", 1, "removed"),
  ];
  const r = reviewProject(data, "p", entries);
  assert.equal(r.estimate, 8.5);
  const feedback = reviewProject(data, "p", entries, undefined, [
    { task: "a", status: "active", remaining: 0.75 },
  ]);
  assert.equal(feedback.estimate, 7.5);
  const now = structuredClone(data);
  now.projects[0].rootTasks[0].delivery.actual = "2026-03-04";
  assert.equal(reviewProject(now, "p", [], undefined).estimate, null);
});

test("复盘 · 单一执行项被拆分或由子项继承时，保留原预算，反向合并不虚报增减", async () => {
  const { splitEffort, makeLeaf } = await import(
    "../src/domain/treeActions.ts"
  );
  const { splitNode } = await import("../src/domain/tree.ts");
  const original = structuredClone(data);
  delete original.projects[0].rootTasks[0].delivery;
  const now = structuredClone(original);
  splitEffort(now.projects[0], "a", ["a1", "a2"], 2, now.calendar);
  const r = reviewProject(now, "p", [log("development", 1, "a1")], original);
  assert.equal(r.added, 0);
  assert.equal(r.removed, 0);
  assert.equal(r.current.days, r.base.days);
  assert.equal(r.actual, 1);
  assert.equal(r.rows.filter((x) => x.relation === "split").length, 2);
  assert.equal(r.rows.filter((x) => !x.item).length, 0);
  assert.equal(
    r.rows.reduce((sum, x) => sum + (x.baselineDays ?? 0), 0),
    r.base.days,
  );
  const delayed = structuredClone(now);
  for (const item of delayed.projects[0].features[0].tasks)
    item.start = "2026-04-01";
  const late = reviewProject(delayed, "p", [], original);
  assert.equal(late.compared, 1);
  assert.equal(late.late, 1);
  const inherited = structuredClone(data);
  splitNode(inherited.projects[0], "a", "child");
  const child = reviewProject(
    inherited,
    "p",
    [log("development", 1, "child")],
    data,
  );
  assert.equal(child.added, 0);
  assert.equal(child.removed, 0);
  assert.equal(child.rows.find((x) => x.id === "child").baselineDays, 5);
  const merged = structuredClone(inherited);
  makeLeaf(merged.projects[0], "a", 5);
  const back = reviewProject(merged, "p", [log("development", 1)], inherited);
  assert.equal(back.added, 0);
  assert.equal(back.removed, 0);
  assert.equal(back.rows.find((x) => x.id === "a").baselineDays, 5);
  assert.equal(back.outside, 0);
});

test("复盘 · 开发准出和完整交付都使用所选快照日历，忽略手填承诺，新增任务不算延期", () => {
  const base = structuredClone(data);
  const original = base.projects[0].rootTasks[0];
  original.baseline = "2026-04-30";
  original.delivery.releaseBaseline = "2026-04-28";
  base.calendar["2026-03-05"] = false;
  const now = structuredClone(data);
  const current = now.projects[0].rootTasks[0];
  current.delivery.actual = "2026-03-06";
  current.actual = "2026-03-12";
  now.projects[0].rootTasks.push({ ...current, id: "added" });
  const report = reviewProject(now, "p", [], base);
  const row = report.rows.find((x) => x.id === "a");
  assert.equal(row.release.baseline, "2026-03-04");
  assert.equal(row.release.delta, 1);
  assert.equal(row.delivery.baseline, analyze(base).items.get("a").end);
  assert.equal(row.delivery.delta, 1);
  assert.equal(report.rows.find((x) => x.id === "added").delivery.delta, null);
  assert.equal(
    reviewProject(base, "p", []).rows.find((x) => x.id === "a").delivery.delta,
    null,
  );
});

test("复盘 · 实际准出晚于预计交付时，偏差按最新可交付日计算", () => {
  const now = structuredClone(data);
  now.projects[0].rootTasks[0].delivery.actual = "2026-03-16";
  const r = reviewProject(now, "p", [], data);
  const dates = r.rows.find((row) => row.id === "a").delivery;
  assert.equal(dates.expected, "2026-03-10");
  assert.equal(dates.forecast, "2026-03-16");
  assert.equal(dates.delta, 4);
});

test("复盘 · 重叠的准出、交付和项目偏差共用本次基线日历", () => {
  const base = structuredClone(data);
  const project = base.projects[0];
  project.overheads = [];
  const starts = [
    ["2026-03-02", "2027-03-01"],
    ["2026-03-03", "2027-03-02"],
    ["2027-03-03", "2026-03-02"],
    ["2026-03-04", "2026-03-04"],
  ];
  project.rootTasks = starts.map(([start], i) => ({
    ...task,
    id: "t" + i,
    start,
  }));
  const current = structuredClone(base);
  const now = current.projects[0];
  for (const [i, t] of now.rootTasks.entries()) t.start = starts[i][1];
  now.review = { actual: "2027-03-01" };
  const calendar = { "2026-08-01": true, "2026-08-03": false };
  let reads = 0;
  base.calendar = {
    ...calendar,
    get "2026-08-01"() {
      reads++;
      return calendar["2026-08-01"];
    },
  };
  for (const work of [true, false]) {
    calendar["2026-08-01"] = work;
    const r = reviewProject(current, "p", [], base);
    assert.equal(reads, 1);
    reads = 0;
    for (const row of r.rows) {
      for (const date of [row.release, row.delivery]) {
        assert.equal(
          date.delta,
          compareDue(date.baseline, date.due, calendar).delta,
        );
      }
    }
    assert.deepEqual(
      r.eta,
      compareDue(project.to, now.review.actual, calendar),
    );
  }
});

test("复盘 · 年界、闰日和休息日偏差与单项一致，保留提前、零工作日及缺失日期", () => {
  const calendar = {
    "2099-12-31": false,
    "2000-01-01": true,
    "2028-02-29": false,
    "2028-03-04": true,
  };
  const dates = [
    undefined,
    "",
    "2000-01-01",
    "2000-01-02",
    "2028-02-28",
    "2028-02-29",
    "2028-03-04",
    "2099-12-30",
    "2099-12-31",
  ];
  const compare = dueComparator(calendar);
  for (const from of dates)
    for (const to of dates)
      assert.deepEqual(compare(from, to), compareDue(from, to, calendar));
});
