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
    (d) => (d.projects[0].features[0].tasks[0].days = 0.49),
    (d) => (d.projects[0].features[0].tasks[0].owner = ["p1", "p2"]),
    (d) => d.people[6].windows.push(d.people[6].windows[0]),
  ]) {
    const d = sample();
    fn(d);
    assert.throws(() => validate(d));
  }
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
