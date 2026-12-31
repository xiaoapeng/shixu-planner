import assert from "node:assert/strict";
import test from "node:test";
import { groupSchedule } from "../src/domain/dependencies.ts";
import { workdayDelta } from "../src/domain/plan.ts";

const day = (d) => "2027-01-" + String(d).padStart(2, "0");
const task = (id, start, days = 1, predecessors = []) => ({
  id,
  name: id,
  owner: "",
  start: day(start),
  rate: 1,
  days,
  predecessors,
});
const plan = (rootTasks, calendar) => ({
  calendar,
  people: [],
  projects: [
    {
      id: "p",
      name: "交付",
      from: day(1),
      to: day(29),
      features: [],
      phases: [],
      marks: [],
      rootTasks,
    },
  ],
});

test("同一轮重复依赖只推算一次相同的正向和反向日期，改历后重新计算", () => {
  const calendar = {};
  const reads = { 5: 0, 26: 0 };
  // Probe intermediate weekdays in the two walks without adding overrides.
  for (const d of [5, 26]) {
    Object.defineProperty(calendar, day(d), {
      configurable: true,
      get() {
        reads[d]++;
        return true;
      },
    });
  }
  const links = ["a", "b"].map((id) => ({ id, type: "FS", lag: 2 }));
  const data = plan(
    [
      task("a", 4),
      task("b", 4),
      task("c", 12, 2, links),
      task("d", 12, 2, links),
    ],
    calendar,
  );
  const before = groupSchedule(data).rows;
  assert.equal(before.get("c").minStart, day(7));
  assert.equal(before.get("a").latest, day(25));
  assert.deepEqual(reads, { 5: 1, 26: 1 });
  for (const d of [5, 26]) {
    delete calendar[day(d)];
    calendar[day(d)] = false;
  }
  const after = groupSchedule(data).rows;
  assert.equal(after.get("c").minStart, day(8));
  assert.equal(after.get("a").latest, day(22));
});

test("同一张依赖图按各自的起止事件、工作日间隔和补班计算正反向约束", () => {
  const cases = [
    ["FS", 12, null, 26],
    ["SS", 8, null, 28],
    ["FF", null, 9, 28],
    ["SF", null, 8, 29],
  ];
  const tasks = cases.flatMap(([type]) => [
    task(type, 7, 2),
    task(type + "目标", 14, 2, [{ id: type, type, lag: 1 }]),
  ]);
  const { rows } = groupSchedule(
    plan(tasks, { [day(9)]: true, [day(11)]: false }),
  );
  for (const [type, start, finish, latest] of cases) {
    const target = rows.get(type + "目标");
    assert.equal(target.minStart, start ? day(start) : "", type);
    assert.equal(target.minFinish, finish ? day(finish) : "", type);
    assert.equal(rows.get(type).latest, day(latest), type);
  }
});

test("同一依赖的原排期冲突与上游顺延后的约束分开计算", () => {
  const tasks = [
    task("a", 7, 2),
    task("b", 8, 1, [{ id: "a", lag: 0 }]),
    task("c", 8, 1, [{ id: "b", lag: 0 }]),
  ];
  const { rows } = groupSchedule(
    plan(tasks, { [day(9)]: true, [day(11)]: false }),
  );
  assert.equal(rows.get("c").violations[0].requiredDate, day(9));
  assert.equal(rows.get("c").minStart, day(12));
  assert.equal(rows.get("c").projected, day(12));
});

test("多任务计算浮动时间只索引一次日历，包含晚端并保留负数和零", () => {
  let scans = 0;
  const overrides = { [day(9)]: true, [day(11)]: false, [day(30)]: true };
  const calendar = new Proxy(overrides, {
    ownKeys(target) {
      scans++;
      return Reflect.ownKeys(target);
    },
  });
  const tasks = [4, 8, 9, 29, 30, 31].map((d) => task(String(d), d));
  const { rows } = groupSchedule(plan(tasks, calendar));
  for (const row of rows.values()) {
    assert.equal(row.slack, workdayDelta(row.projected, row.latest, overrides));
  }
  assert.equal(rows.get("29").slack, 0);
  assert.equal(rows.get("30").slack, -1);
  assert.equal(scans, 1);
});
