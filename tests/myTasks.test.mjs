import test from "node:test";
import assert from "node:assert/strict";
import { sample } from "../src/domain/sample.ts";
import { analyze } from "../src/domain/plan.ts";
import { personalWork, tasksOn, teamFeedback } from "../src/domain/myTasks.ts";

const day = "2027-01-11";
const mine = (data, progress = [], person = "p2") =>
  personalWork(data, analyze(data), person, progress, day);
const ids = (rows) => rows.map((r) => r.item.task.id).sort();

test("绑定按人员编号归集原有跨项目执行项，改期、换人、解绑都跟随最新计划", () => {
  const data = sample();
  data.people[0].name = "周宁";
  const before = mine(data);
  assert.deepEqual(ids(before.全部), ["at1", "dt0", "et0", "ft0"]);
  const today = tasksOn(before.全部, day, data.calendar);
  assert.deepEqual(ids(today), ["at1", "et0", "ft0"]);
  assert.equal(
    today.reduce((n, r) => n + r.load, 0),
    2,
  );
  assert.equal(
    today.every((r) => r.risks.includes("人力超载")),
    true,
  );
  assert.deepEqual(ids(before.即将开始), ["dt0"]);
  assert.deepEqual(ids(before.即将到期), ["at1", "dt0", "et0", "ft0"]);
  assert.deepEqual(ids(mine(data, [], "").全部), []);
  assert.deepEqual(ids(mine(data, [], "missing").全部), []);
  data.projects[1].features[0].tasks[0].owner = "p0";
  data.projects[2].features[0].tasks[0].start = "2027-01-18";
  const after = mine(data);
  assert.deepEqual(ids(after.全部), ["at1", "dt0", "ft0"]);
  assert.deepEqual(ids(after.即将开始), ["dt0", "ft0"]);
  assert.deepEqual(ids(after.即将到期), ["at1", "dt0"]);
  assert.deepEqual(ids(tasksOn(after.全部, day, data.calendar)), ["at1"]);
});

test("待估算、根任务、暂停、事件、等待和公共投入各按日历口径展示", () => {
  const data = sample();
  const project = data.projects[0];
  const t = { name: "跟进", owner: "p2", days: 0, rate: 1, start: day };
  project.rootTasks = [
    { ...t, id: "unknown", mode: "unknown", start: "" },
    { ...t, id: "todo", days: 1, start: "" },
    { ...t, id: "paused", days: 1, profile: [0, 0.25] },
    { ...t, id: "event", mode: "event" },
    { ...t, id: "wait", mode: "wait", waitDays: 2, waitUnit: "calendar" },
  ];
  project.overheads = [
    {
      id: "care",
      owner: "p2",
      name: "维护",
      scope: "project",
      mode: "rate",
      rate: 0.2,
    },
  ];
  data.calendar["2027-01-12"] = false;
  const work = mine(data);
  assert.deepEqual(ids(work.待排), ["todo", "unknown"]);
  assert.deepEqual(ids(work.公共投入), ["care"]);
  assert.ok(ids(work.即将开始).includes("paused"));
  assert.equal(work.全部.length, 10);
  const rows = tasksOn(work.全部, day, data.calendar);
  assert.deepEqual(ids(rows), ["at1", "care", "et0", "event", "ft0", "wait"]);
  assert.equal(
    rows.reduce((n, r) => n + r.load, 0),
    2.2,
  );
  assert.deepEqual(ids(tasksOn(work.全部, "2027-01-12", data.calendar)), [
    "wait",
  ]);
  assert.equal(
    tasksOn(work.全部, "2027-01-13", data.calendar).find(
      (r) => r.item.task.id === "paused",
    ).load,
    0.25,
  );
});

test("受阻、逾期、超周期、基线和前置冲突可并列，验收以实际完成日为准，保留原投入", () => {
  const data = sample();
  const t = data.projects[0].features[0].tasks[1];
  t.start = "2027-01-04";
  t.baseline = "2027-01-06";
  t.predecessors = [{ id: "at0", lag: 0 }];
  data.projects[0].to = "2027-01-06";
  const progress = [{ task: "at1", status: "blocked", note: "等设备", at: 1 }];
  data.projects[0].review = { original: 1, baseline: 1 };
  const baselines = {
    alpha: {
      original: {
        revision: 1,
        calendar: {},
        nodes: {
          at1: {
            due: "2027-01-06",
            release: "",
            source: t.id,
            relation: "same",
          },
        },
      },
    },
  };
  const blocked = personalWork(
    data,
    analyze(data),
    "p2",
    progress,
    day,
    baselines,
  ).风险.find((r) => r.item.task.id === t.id);
  for (const reason of ["受阻", "已逾期", "超周期", "晚于基线", "前置冲突"])
    assert.ok(blocked.risks.includes(reason), reason);
  progress[0].status = "review";
  assert.deepEqual(mine(data, progress).已完成, []);
  t.actual = "2027-01-06";
  const done = mine(data, progress);
  assert.deepEqual(ids(done.已完成), ["at1"]);
  assert.ok(!ids(done.风险).includes(t.id));
  assert.deepEqual(ids(tasksOn(done.全部, "2027-01-07", data.calendar)), [
    "at1",
  ]);
});

test("项目编辑只汇总有权限项目的反馈，组管理者可查看全组，待验收优先", () => {
  const data = sample();
  const model = analyze(data);
  const progress = [
    { task: "at1", status: "active", at: 10 },
    { task: "et0", status: "review", at: 8 },
    { task: "removed", status: "review", at: 9 },
  ];
  const rows = (projects, manager = false) =>
    teamFeedback(model, { projects, manager }, progress);
  assert.deepEqual(rows([]), []);
  assert.deepEqual(ids(rows(["alpha"])), ["at1"]);
  assert.deepEqual(
    rows([], true).map((r) => r.item.task.id),
    ["et0", "at1"],
  );
});

test("个人风险忽略旧承诺和新增项，优先读取批准版本的两个节点", () => {
  const data = sample(),
    p = data.projects[0],
    t = p.features[0].tasks[1];
  t.baseline = "2027-01-01";
  t.delivery = {
    testDays: 5,
    unit: "work",
    strategy: "parallel",
    repair: 1,
    releaseBaseline: "2027-01-02",
  };
  const m = analyze(data);
  const risks = (baselines) =>
    personalWork(data, m, t.owner, [], day, baselines)
      .全部.find((r) => r.item.task.id === t.id)
      .risks.filter((x) => x.includes("基线"));
  assert.deepEqual(risks(), []);
  p.review = { original: 1, baseline: 2 };
  const snapshot = (revision, release, due) => ({
    revision,
    calendar: {},
    nodes: { at1: { release, due, source: "at1", relation: "same" } },
  });
  const map = {
    alpha: {
      original: snapshot(1, "2027-01-01", "2027-01-02"),
      approved: snapshot(2, "2027-02-01", "2027-02-02"),
    },
  };
  assert.deepEqual(risks(map), []);
  map.alpha.approved.nodes.at1.release = "2027-01-01";
  assert.deepEqual(risks(map), ["准出晚于基线"]);
  map.alpha.approved.nodes.at1.due = "2027-01-02";
  assert.deepEqual(risks(map), ["准出晚于基线", "晚于基线"]);
  map.alpha.approved.nodes.at1 = {
    due: "",
    release: "",
    relation: "added",
    source: "",
  };
  assert.deepEqual(risks(map), []);
});
