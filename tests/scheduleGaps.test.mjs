import test from "node:test";
import assert from "node:assert/strict";
import { add, schedule } from "../src/domain/plan.ts";
import { dateWindow, ruler } from "../src/domain/timeline.ts";
import { overheadItem } from "../src/domain/overhead.ts";
import { scheduleGaps } from "../src/domain/scheduleGaps.ts";

const day = (n) => add("2027-01-01", n - 1);
const span = (first, last) => ({ first: day(first), last: day(last) });
const dates = (count) => dateWindow({ first: day(1), count }, null).dates;
const item = (n, fields = {}) => {
  const task = { start: day(n), rate: 1, days: 1, ...fields };
  return { ...schedule(task, {}), task };
};

test("100 天窗口只保留两端任务，短窗口首尾空档至少有三列", () => {
  const left = item(1, { mode: "wait", waitUnit: "calendar", waitDays: 5 });
  const right = item(96, { mode: "wait", waitUnit: "calendar", waitDays: 5 });
  assert.deepEqual(scheduleGaps(dates(100), [right, left], [], [], []), [
    span(6, 95),
  ]);
  assert.deepEqual(scheduleGaps(dates(12), [item(4), item(7)], [], [], []), [
    span(1, 3),
    span(8, 12),
  ]);
});

// Put an event in every column except the specified idle runs.
function gapsIn(count, runs) {
  const days = dates(count);
  const busy = days.filter(
    (_, i) => !runs.some(([first, last]) => i + 1 >= first && i + 1 <= last),
  );
  return scheduleGaps(days, [], [], [], busy);
}

test("按折叠前的可见日期范围取舍短空档，超长项目仍识别十列空档", () => {
  const runs = [
    [3, 4],
    [7, 9],
    [12, 15],
    [18, 22],
  ];
  assert.deepEqual(gapsIn(30, runs), [span(7, 9), span(12, 15), span(18, 22)]);
  assert.deepEqual(gapsIn(100, runs), [span(18, 22)]);
  assert.deepEqual(
    gapsIn(365, [
      [2, 10],
      [300, 309],
    ]),
    [span(300, 309)],
  );
  assert.deepEqual(
    gapsIn(100, [
      [1, 4],
      [96, 100],
    ]),
    [span(96, 100)],
  );
});

test("密集的中等空档节省一成以下时不折，达到两成时适当下调但不折零碎间隔", () => {
  const runs = Array.from({ length: 7 }, (_, i) => [i * 10 + 1, i * 10 + 4]);
  assert.deepEqual(gapsIn(100, runs.slice(0, 3)), []);
  assert.deepEqual(
    gapsIn(100, [...runs, [72, 74], [90, 91]]),
    runs.map(([first, last]) => span(first, last)),
  );
  // A single long break already frees enough room. Keep shorter pauses visible.
  assert.deepEqual(gapsIn(100, [...runs, [77, 100]]), [span(77, 100)]);
});

test("任务中的暂停、验收等待、公共投入和重叠区间都不是空档", () => {
  const work = item(4, { days: 2, profile: [1, 0, 0, 0, 1] });
  const dual = item(8, {
    days: 2,
    delivery: {
      repair: 1,
      testDays: 6,
      unit: "calendar",
      strategy: "parallel",
    },
  });
  const overhead = overheadItem(
    {
      id: "o",
      name: "看护",
      owner: "",
      scope: "custom",
      from: day(19),
      to: day(22),
      mode: "rate",
      rate: 0.5,
    },
    { phases: [] },
    {},
  );
  assert.equal(dual.end, day(14));
  assert.deepEqual(
    scheduleGaps(dates(26), [overhead, dual, work], [], [], []),
    [span(1, 3), span(15, 18), span(23, 26)],
  );
});

test("阶段、里程碑、实际和基线的两种交付节点、汇总标记逐一分隔空档", () => {
  const task = item(4, {
    days: 2,
    actual: day(22),
    baseline: day(26),
    delivery: {
      repair: 1,
      testDays: 1,
      unit: "work",
      strategy: "parallel",
      actual: day(14),
      releaseBaseline: day(18),
    },
  });
  assert.deepEqual(
    scheduleGaps(
      dates(41),
      [task],
      [{ date: day(10) }],
      [{ date: day(30) }],
      [day(34), day(38)],
    ),
    [
      span(1, 3),
      span(6, 9),
      span(11, 13),
      span(15, 17),
      span(19, 21),
      span(23, 25),
      span(27, 29),
      span(31, 33),
      span(35, 37),
      span(39, 41),
    ],
  );
});

test("隐藏休息日后，周末事件与里程碑的映射边界保留，按可见列数判断空档", () => {
  const weekdays = dateWindow({ first: day(4), count: 19 }, {}).dates;
  assert.deepEqual(
    scheduleGaps(
      weekdays,
      [item(9, { mode: "event" })],
      [],
      [{ date: day(17) }],
      [],
    ),
    [span(4, 8), span(12, 15), span(19, 22)],
  );
  assert.deepEqual(scheduleGaps(weekdays.slice(3, 7), [], [], [], [day(12)]), [
    span(7, 11),
  ]);
  assert.deepEqual(
    scheduleGaps(weekdays.slice(4, 7), [], [], [], [day(12)]),
    [],
  );
});

test("空窗口、仅未排期及窗口外工作不折叠，跨界工作按可见范围保护", () => {
  assert.deepEqual(scheduleGaps([], [], [], [], []), []);
  assert.deepEqual(
    scheduleGaps(dates(20), [item(5, { start: "" }), item(25)], [], [], []),
    [],
  );
  assert.deepEqual(
    scheduleGaps(
      dates(20).slice(5),
      [
        item(2, { mode: "wait", waitUnit: "calendar", waitDays: 7 }),
        item(17, { mode: "wait", waitUnit: "calendar", waitDays: 10 }),
      ],
      [],
      [],
      [],
    ),
    [span(9, 16)],
  );
});

test("跨月空档在上下两排刻度中都只占一格，且不借用相邻月份的文字", () => {
  const span = { first: "2027-01-04", count: 100 };
  const gap = { first: "2027-01-09", last: "2027-04-08" };
  const win = dateWindow(span, null, [gap]);
  for (const width of [180, 980]) {
    const { bands, ticks } = ruler(span, width, win.dates, [gap]);
    for (const row of [bands, ticks]) {
      assert.equal(
        row.reduce((sum, t) => sum + t.count, 0),
        11,
      );
      assert.deepEqual(
        row.find((t) => t.date === gap.first),
        { date: gap.first, last: gap.last, count: 1, offset: 5, label: "" },
      );
      assert.equal(row.find((t) => t.offset === 6).date, "2027-04-09");
    }
  }
});
