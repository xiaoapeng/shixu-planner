import test from "node:test";
import assert from "node:assert/strict";
import {
  schedule,
  official,
  parseCalendar,
  analyze,
  range,
  add,
  work,
  fmt,
  capacity,
  pack,
  completion,
} from "../src/domain/plan.ts";
import { sample } from "../src/domain/sample.ts";
import { validate } from "../src/server/validate.ts";
const dates = official();
const demo = sample();
test("拖动阶段起点按自然日移动，不能越过项目边界或相邻阶段", async () => {
  const { phaseStart } = await import("../src/domain/plan.ts");
  const p = sample().projects[0];
  const [first, second, , last] = p.phases;
  p.phases.reverse();
  assert.equal(phaseStart(p, first, "2027-01-01"), p.from);
  assert.equal(phaseStart(p, second, "2027-01-01"), "2027-01-05");
  assert.equal(phaseStart(p, second, "2027-01-10"), "2027-01-10");
  assert.equal(phaseStart(p, second, "2027-01-28"), "2027-01-17");
  assert.equal(phaseStart(p, last, "2027-02-01"), p.to);
  assert.equal(second.date, "2027-01-09");
});
const t = { ...demo.projects[0].features[0].tasks[0], days: 3, rate: 0.5 };
test("3 人天，0.5 投入，跨周末需要六个工作日", () => {
  const plan = schedule(t, dates);
  assert.equal(plan.slots.length, 6);
  assert.equal(plan.end, "2027-01-11");
  assert.equal(fmt(21.75, true), 1);
});
test("小数结算，最后一天只扣余量", () => {
  const x = schedule({ ...t, days: 0.7, rate: 0.3 }, dates);
  assert.deepEqual(
    x.slots.map((a) => a.load),
    [0.3, 0.3, 0.1],
  );
});
test("法定假日与周日补班", () => {
  assert.equal(
    schedule({ ...t, start: "2027-02-05" }, dates).start,
    "2027-02-14",
  );
  assert.equal(work("2027-01-31", dates), true);
  assert.equal(work("2027-09-26", dates), true);
  assert.equal(work("2027-10-07", dates), false);
  assert.equal(work("2027-10-09", dates), true);
  assert.equal(work("2027-06-09", dates), false);
});
test("年度日历支持闰年并拒绝重复和缺失日期", () => {
  const rows = range(366).map((i) => add("2028-01-01", i) + ",work");
  const parse = (rows) =>
    parseCalendar("date,type\n" + rows.join("\n"), "2028");
  assert.equal(Object.keys(parse(rows)).length, 366);
  assert.throws(() => parse(rows.slice(1)));
  assert.throws(() => parse([...rows, rows[0]]));
});
test("三项目同时超载，紧凑排列保持重叠任务分行", () => {
  const m = analyze(demo);
  const cell = m.conflicts.find(
    (c) => c.person.id === "p2" && c.day === "2027-01-11",
  );
  assert.equal(cell.used, 2);
  assert.equal(cell.items.length, 3);
  const items = ["at0", "at1", "at2", "at3"].map((id) => m.items.get(id));
  assert.equal(pack(items).length, 2);
  assert.equal(completion(items), "2027-01-21");
  assert.equal(completion([...items, m.items.get("dt1")]), "");
});
test("分时段人力可设置为 0", () => {
  const who = {
    rate: 1,
    windows: [{ from: "2027-01-04", to: "2027-01-06", rate: 0 }],
  };
  assert.equal(capacity(who, "2027-01-06"), 0);
  assert.equal(capacity(who, "2027-01-07"), 1);
});
test("人力上限、最小工作量、单人指派、时段重叠校验", () => {
  for (const fn of [
    (d) => (d.people[0].rate = 1.1),
    (d) => (d.projects[0].features[0].tasks[0].days = 0.009),
    (d) => (d.projects[0].features[0].tasks[0].owner = ["p1", "p2"]),
    (d) => d.people[6].windows.push(d.people[6].windows[0]),
  ]) {
    const d = sample();
    fn(d);
    assert.throws(() => validate(d));
  }
});
test("均匀顺延限制一年内开工，开工后允许跨连续休息日交付", async () => {
  const { nextAvailable } = await import("../src/domain/plan.ts");
  const data = sample();
  const task = data.projects[0].features[0].tasks[0];
  Object.assign(task, { start: "2027-01-04", days: 2, rate: 1 });
  const p = data.people.find((x) => x.id === task.owner);
  p.windows = [{ from: task.start, to: "2027-12-31", rate: 0 }];
  data.calendar = Object.fromEntries(
    [4, 5, 6, 7].map((d) => ["2028-01-0" + d, false]),
  );
  const m = analyze(data);
  assert.equal(nextAvailable(task, m, data.calendar), "2028-01-03");
  assert.equal(nextAvailable(task, m, data.calendar, "2028-01-09"), "");
  assert.equal(
    nextAvailable(task, m, { ...data.calendar, "2028-01-03": false }),
    "",
  );
});
test("错峰建议跳过其他项目，自身占用不重复计算", async () => {
  const { nextAvailable } = await import("../src/domain/plan.ts");
  const model = analyze(demo);
  const t = model.items.get("at1").task;
  const start = nextAvailable(t, model, dates);
  assert.equal(start, "2027-01-19");
  assert.equal(
    nextAvailable(model.items.get("at0").task, model, dates),
    "2027-01-04",
  );
});

test("项目总需求包含未排期和未指派的 L3，合计后按 21.75 人日换算，不受其他项目冲突影响", async () => {
  const { projectEffort } = await import("../src/domain/plan.ts");
  const data = sample();
  const first = data.projects[0];
  const items = [...analyze(data).items.values()].filter(
    (i) => i.project === first,
  );
  const effort = projectEffort(items);
  assert.deepEqual(effort.total, { days: 59, months: 2.713 });
  assert.equal(effort.scheduled.days + effort.pending.days, 59);
  assert.equal(effort.pending.days, 10);
  assert.deepEqual(projectEffort([]).total, { days: 0, months: 0 });
  const fractional = [
    { task: { days: 10.01, owner: "p" }, end: "2027-01-04" },
    { task: { days: 11.74, owner: "p" }, end: "" },
  ];
  const value = projectEffort(fractional);
  assert.deepEqual(value.total, { days: 21.75, months: 1 });
  assert.equal(value.pending.days, 11.74);
});
