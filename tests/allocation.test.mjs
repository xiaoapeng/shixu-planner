import test from "node:test";
import assert from "node:assert/strict";
import * as plan from "../src/domain/plan.ts";
import { sample } from "../src/domain/sample.ts";
import { validate } from "../src/server/validate.ts";

const demo = sample();
const model = plan.analyze(demo);
const login = model.items.get("at1").task;
const variable = {
  ...login,
  days: 1.3,
  rate: 0.5,
  start: "2027-01-08",
  profile: [0.25, 0, null, 0.4],
};

test("逐日投入按工作日移动，空档不占人力，尾日只用余量", () => {
  const q = plan.schedule(variable, {});
  assert.deepEqual(q.slots, [
    { day: "2027-01-08", load: 0.25 },
    { day: "2027-01-12", load: 0.5 },
    { day: "2027-01-13", load: 0.4 },
    { day: "2027-01-14", load: 0.15 },
  ]);
  assert.equal(q.timeline.length, 5);
  assert.equal(q.end, "2027-01-14");
  const shifted = plan.schedule(
    { ...variable, start: "2027-01-09" },
    {
      "2027-01-10": true,
      "2027-01-12": false,
    },
  );
  assert.equal(shifted.start, "2027-01-10");
  assert.equal(shifted.end, "2027-01-15");
  assert.deepEqual(
    shifted.slots.map((s) => s.load),
    q.slots.map((s) => s.load),
  );
});

test("自动避让先扣除自身旧排期，再合并同组全部项目，不隐藏既有超载", () => {
  const before = JSON.stringify(demo);
  const fit = plan.fitCapacity(login, model, demo.calendar);
  assert.deepEqual(fit.profile, [null, null, null, 0, 0, 0, 0, 0, 0.5]);
  const task = { ...login, profile: fit.profile };
  const q = plan.schedule(task, demo.calendar);
  assert.equal(q.end, "2027-01-19");
  assert.equal(plan.overloads(task, model, q.slots).length, 0);
  assert.equal(plan.availability(login, model, "2027-01-13").excess, 0.5);
  assert.equal(plan.availability(login, model, "2027-01-06").free, 1);
  assert.equal(JSON.stringify(demo), before);
  const copy = sample();
  copy.projects[0].features[0].tasks[1] = task;
  const after = plan.analyze(validate(copy));
  assert.equal(after.cells.get("p2/2027-01-11").used, 1);
  assert.equal(after.cells.get("p2/2027-01-13").used, 1.5);
  assert.equal(after.errors.has(login.id), false);
  assert.deepEqual(
    after.conflicts.filter((c) => c.person.id === "p2").map((c) => c.day),
    ["2027-01-13", "2027-01-14", "2027-01-15"],
  );
});

test("阶段性可用量、每日上限、无可用人力和起始空档", () => {
  const data = sample();
  const person = data.people[2];
  person.rate = 0;
  person.windows = [{ from: "2027-01-07", to: "2027-01-08", rate: 0.35 }];
  const m = plan.analyze(data);
  const t = { ...login, days: 0.55, rate: 0.3 };
  const fit = plan.fitCapacity(t, m, data.calendar);
  const q = plan.schedule({ ...t, profile: fit.profile }, data.calendar);
  assert.equal(q.start, "2027-01-06");
  assert.deepEqual(q.slots, [
    { day: "2027-01-07", load: 0.3 },
    { day: "2027-01-08", load: 0.25 },
  ]);
  assert.equal(plan.fitCapacity(login, m, data.calendar), null);
  assert.equal(
    plan.fitCapacity({ ...login, owner: "" }, m, data.calendar),
    null,
  );
});

test("第 3600 个工作日允许完成，超限、无效日期和非百分位不能保存", () => {
  const data = sample(),
    task = data.projects[0].features[0].tasks[0];
  Object.assign(task, { days: 36, rate: 0.01 });
  validate(data);
  for (const profile of [
    [0],
    [1.01],
    [-1],
    [0.001],
    ["0.1"],
    {},
    Array(3601).fill(0),
  ]) {
    task.profile = profile;
    assert.throws(() => validate(data));
  }
  Object.assign(task, { profile: [0], start: "2099-12-31", days: 1, rate: 1 });
  assert.throws(() => validate(data));
  assert.equal(plan.schedule(task, {}).end, "");
});

test("按选择顺序协调多项目，保留未勾选的投入并报告未解决的冲突", () => {
  const before = JSON.stringify(demo);
  const one = plan.coordinate("p2", ["at1"], model, demo.calendar);
  assert.deepEqual(one.remaining, ["2027-01-13", "2027-01-14", "2027-01-15"]);
  const both = plan.coordinate("p2", ["at1", "dt0"], model, demo.calendar);
  assert.equal(both.remaining.length, 0);
  assert.equal(both.changes.get("at1").end, "2027-01-14");
  const reverse = plan.coordinate("p2", ["dt0", "at1"], model, demo.calendar);
  assert.equal(reverse.changes.get("at1").end, "2027-01-20");
  assert.equal(JSON.stringify(demo), before);
  const copy = sample();
  for (const f of copy.projects[0].features)
    for (const t of f.tasks)
      if (both.changes.has(t.id)) t.profile = both.changes.get(t.id).profile;
  const next = plan.analyze(validate(copy));
  assert.equal(
    next.conflicts.some((c) => c.person.id === "p2"),
    false,
  );
  assert.deepEqual(copy.projects.slice(1), demo.projects.slice(1));
  assert.equal(plan.coordinate("p2", ["at0"], model, demo.calendar), null);
});

test("不同工作量和小数投入下，自动排期守恒且无新增超载", () => {
  for (let i = 0; i < 50; i++) {
    const task = {
      ...login,
      days: (50 + i * 13) / 100,
      rate: (1 + ((i * 17) % 100)) / 100,
    };
    const fit = plan.fitCapacity(task, model, demo.calendar);
    const updated = { ...task, profile: fit.profile };
    const q = plan.schedule(updated, demo.calendar);
    assert.equal(q.end, fit.end);
    assert.equal(q.timeline.length, plan.duration(updated));
    assert.equal(plan.overloads(updated, model, q.slots).length, 0);
    assert.equal(plan.fmt(q.slots.reduce((n, v) => n + v.load, 0)), task.days);
    assert.ok(
      q.slots.every(
        (v) => v.load <= task.rate && plan.work(v.day, demo.calendar),
      ),
    );
  }
});
