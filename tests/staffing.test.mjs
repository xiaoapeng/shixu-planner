import test from "node:test";
import assert from "node:assert/strict";
import { sample } from "../src/domain/sample.ts";
import {
  analyze,
  fitCapacity,
  schedule,
  overloads,
} from "../src/domain/plan.ts";
import { assertPublishedChange, trial } from "../src/domain/scenarios.ts";
import { recommend } from "../src/domain/staffing.ts";

const day = (n) => "2027-01-" + String(n).padStart(2, "0");
const task = {
  id: "new",
  name: "新需求",
  days: 2,
  rate: 1,
  start: "",
  owner: "",
};
function setup() {
  const data = sample();
  const project = data.projects[0];
  project.features = [];
  data.projects = [project];
  data.people = data.people.slice(0, 1);
  return data;
}
function run(data, item, target, options = {}) {
  return recommend(data, analyze(data), data.projects[0], item, {
    today: day(4),
    from: day(4),
    target,
    ...options,
  });
}

test("路线图案例保留其他项目，排除本项预订，缺 1 人日", () => {
  const data = sample();
  const copy = structuredClone(data);
  const login = data.projects[0].features[0].tasks[1];
  const result = run(data, login, day(11), { from: day(6) });
  const zhou = result.candidates.find((c) => c.person.id === login.owner);
  assert.equal(zhou.gap, 1);
  assert.equal(zhou.available, 3);
  assert.equal(zhou.projects, 2);
  assert.equal(zhou.earliest.end, day(19));
  assert.equal(zhou.latest, null);
  assert.deepEqual(data, copy);
});

test("倒排保留特殊时段、暂停和补班，逐日投入按百分之一人天扣减", () => {
  const data = setup();
  data.calendar[day(9)] = true;
  data.people[0].windows = [{ from: day(8), to: day(8), rate: 0 }];
  const result = run(data, { ...task, days: 0.7, rate: 0.3 }, day(10));
  const c = result.candidates[0];
  assert.equal(c.latest.start, day(6));
  assert.equal(c.latest.end, day(9));
  const t = { ...task, days: 0.7, rate: 0.3, ...c.latest.patch };
  const plan = schedule(t, data.calendar);
  assert.deepEqual(
    plan.timeline.map((s) => s.load),
    [0.1, 0.3, 0, 0.3],
  );
  assert.deepEqual(overloads(t, analyze(data), plan.slots), []);
  assert.equal(c.earliest.end, day(6));
});

test("要求连续投入时分散余量不可拼接，仍可给出延期后的预计日期", () => {
  const data = setup();
  data.people[0].windows = [{ from: day(5), to: day(5), rate: 0 }];
  const [c] = run(data, task, day(6), { continuous: true }).candidates;
  assert.equal(c.available, 1);
  assert.equal(c.gap, 1);
  assert.equal(c.latest, null);
  assert.equal(c.earliest.end, day(7));
});

test("按技能、熟练度匹配，技能不足的空闲不可承接", () => {
  const data = setup();
  const skills = [{ name: "Go", level: 3 }];
  data.people[0].skills = [{ name: "go", level: 2 }];
  data.people.push({ ...data.people[0], id: "other", skills });
  const { candidates } = run(data, { ...task, skills }, day(7));
  assert.equal(candidates[0].person.id, "other");
  assert.equal(candidates[1].gap, task.days);
  assert.equal(candidates[1].latest, null);
  assert.ok(candidates[1].missing.length);
});

test("新建项按草稿前置及间隔计算，前置待排时不能虚构日期", () => {
  const data = setup();
  data.projects[0].rootTasks = [
    { ...task, id: "pre", owner: "p0", start: day(4) },
  ];
  const draft = { ...task, predecessors: [{ id: "pre", lag: 1 }] };
  const [c] = run(data, draft, day(7)).candidates;
  assert.equal(c.gap, 1);
  assert.equal(c.earliest.end, day(8));
  data.projects[0].rootTasks[0].start = "";
  assert.match(run(data, draft, day(7)).blocked, /前置/);
});

for (const type of ["FF", "SF"]) {
  const predecessors = [{ id: "pre", type, lag: 0 }];
  const pre = {
    ...task,
    id: "pre",
    start: day(type === "FF" ? 6 : 7),
    owner: "other",
  };
  test(`${type} 收尾日只剩半天，倒排、避让和试排都能按期完成并通过发布`, () => {
    const data = setup();
    const [person] = data.people;
    data.people.push({ ...person, id: "other" });
    person.windows = [
      { from: day(7), to: day(7), rate: 0.5 },
      { from: day(8), to: "2027-03-31", rate: 0 },
    ];
    const t = {
      ...task,
      days: 1.5,
      owner: person.id,
      start: day(4),
      profile: [0.25, 0.25, 0],
      predecessors,
    };
    const [p] = data.projects;
    p.rootTasks = [pre, t];
    p.freezeUntil = day(5);
    const m = analyze(data);
    const { candidates, first, finish, frozenThrough } = run(data, t, day(7), {
      today: day(5),
    });
    const expected = [0.25, 0.25, 0.5, 0.5];
    const loads = (patch) =>
      schedule({ ...t, ...patch }, data.calendar).timeline.map((s) => s.load);
    assert.equal(finish, day(7));
    assert.deepEqual(loads(candidates[0].latest.patch), expected);
    const auto = fitCapacity(t, m, data.calendar, {
      first,
      finish,
      protect: frozenThrough,
    });
    const plan = trial(data, m, person.id, [t.id], day(5), t.id, day(7));
    assert.equal(plan.error, "");
    assert.deepEqual(
      [auto.end, plan.model.items.get(t.id).end],
      [day(7), day(7)],
    );
    assert.deepEqual(loads(auto), expected);
    assert.deepEqual(loads(plan.changes.get(t.id)), expected);
    assert.equal(plan.gap, 0);
    assert.equal(plan.remaining, 0);
    assertPublishedChange(data, plan.data, day(5));
  });

  test(`${type} 工时够但无法按期收尾的人选应排在可按期者之后`, () => {
    const data = setup();
    const [busy] = data.people;
    const skills = [{ name: "Go", level: 1 }];
    busy.skills = skills;
    data.people.push({ ...busy, id: "other" }, { ...busy, id: "free" });
    busy.skills = [{ name: "Go", level: 3 }];
    data.projects[0].rootTasks = [pre];
    busy.windows = [{ from: day(7), to: day(7), rate: 0 }];
    for (const continuous of [false, true]) {
      const { candidates } = run(
        data,
        { ...task, predecessors, skills },
        day(7),
        {
          continuous,
        },
      );
      const late = candidates.find((c) => c.person.id === busy.id);
      assert.equal(late.gap, 0);
      assert.equal(late.latest, null);
      assert.equal(late.earliest.end, day(continuous ? 11 : 8));
      assert.equal(candidates[0].person.id, "free");
      assert.equal(candidates[0].latest.end, day(7));
      assert.equal(candidates.filter((c) => c.latest).length, 1);
    }
  });
}

test("3.2 人月需求与 2.6 人月余量相差 13.05 人日", () => {
  const data = setup();
  data.people[0].windows = [{ from: day(4), to: day(4), rate: 0.55 }];
  const {
    candidates: [c],
  } = run(data, { ...task, days: 69.6 }, "2027-03-29");
  assert.equal(c.gap, 13.05);
});

test("锁定、完成和冻结边界保护已排投入", () => {
  const data = setup();
  assert.match(run(data, { ...task, locked: true }, day(8)).blocked, /锁定/);
  assert.match(run(data, { ...task, actual: day(4) }, day(8)).blocked, /完成/);
  const t = { ...task, owner: "p0", start: day(4), profile: [0.75] };
  data.projects[0].rootTasks = [t];
  data.projects[0].freezeUntil = day(4);
  const result = run(data, t, day(8));
  const [c] = result.candidates;
  assert.equal(result.remaining, 1.25);
  assert.equal(c.latest.start, day(7));
  const actual = schedule({ ...t, ...c.latest.patch }, data.calendar);
  assert.deepEqual(
    actual.timeline.map((s) => s.load),
    [0.75, 0, 0, 0.25, 1],
  );
});

test("关键任务占用与并行项目参与排序，重新指派后旧投入不重复计算", () => {
  const data = setup();
  data.people.push({ ...data.people[0], id: "p1" });
  const [project] = data.projects;
  const old = { ...task, owner: "p1", start: day(4) };
  project.rootTasks = [old];
  data.projects.push({
    ...project,
    id: "key",
    to: day(4),
    // This one-day project cannot reuse the original project's dates or IDs.
    phases: [{ ...project.phases[0], id: "key-phase" }],
    marks: [],
    rootTasks: [
      { ...task, id: "critical", owner: "p0", days: 0.5, start: day(4) },
    ],
  });
  const result = run(data, { ...old, owner: "p0" }, day(7));
  const [first, second] = result.candidates;
  assert.equal(first.person.id, "p1");
  assert.equal(first.available, 4);
  assert.equal(first.projects, 0);
  assert.equal(second.keyLoad, 0.5);
  assert.equal(second.projects, 1);
});

test("连续倒排最后一天按余量分配并跳过余量不足的日期", () => {
  const data = setup();
  data.people[0].windows = [
    { from: day(7), to: day(7), rate: 0.3 },
    { from: day(8), to: day(8), rate: 0.1 },
  ];
  const draft = { ...task, days: 1.3 };
  const [c] = run(data, draft, day(8), { continuous: true }).candidates;
  assert.equal(c.latest.start, day(6));
  assert.equal(c.latest.end, day(7));
  const plan = schedule({ ...draft, ...c.latest.patch }, data.calendar);
  assert.deepEqual(
    plan.timeline.map((s) => s.load),
    [1, 0.3],
  );
});

test("无法新排的日期边界不产生不完整方案，草稿依赖循环直接阻断", () => {
  const data = setup();
  const [c] = run(data, task, "2099-12-31", { from: "2099-12-31" }).candidates;
  assert.equal(c.earliest, null);
  assert.equal(c.latest, null);
  assert.ok(c.gap > 0);
  assert.match(
    run(data, { ...task, predecessors: [{ id: task.id, lag: 0 }] }, day(10))
      .blocked,
    /依赖/,
  );
});

test("双阶段按批准准出和完整交付共同倒排，未达准出仍可给出最早备选日期", () => {
  const data = setup();
  const dual = {
    ...task,
    days: 3,
    delivery: { testDays: 2, unit: "work", strategy: "parallel", repair: 1 },
  };
  const approved = run(data, dual, day(15), { releaseTarget: day(6) })
    .candidates[0];
  assert.equal(
    schedule({ ...dual, ...approved.latest.patch }, data.calendar).release,
    day(6),
  );
  const missed = run(data, dual, day(15), { releaseTarget: day(4) })
    .candidates[0];
  assert.equal(missed.latest, null);
  assert.equal(missed.earliest.release, day(5));
});
