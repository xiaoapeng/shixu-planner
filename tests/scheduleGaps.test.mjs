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

const longWait = (start, length, id = "long") =>
  item(start, { id, mode: "wait", waitUnit: "calendar", waitDays: length });
const ongoing = (a, b, taskId = "long") => ({ ...span(a, b), taskId });

test("一个执行项持续 50 天，中段 40 天标明持续，首尾各保留五天", () => {
  const work = longWait(1, 50);
  const original = structuredClone(work);
  const gaps = scheduleGaps(dates(50), [work], [], [], []);
  assert.deepEqual(gaps, [ongoing(6, 45)]);
  const view = dateWindow({ first: day(1), count: 50 }, null, gaps);
  assert.deepEqual(view.dates, [1, 2, 3, 4, 5, 6, 46, 47, 48, 49, 50].map(day));
  assert.equal(view.step(day(5), 2), day(46));
  assert.equal(view.step(day(46), -2), day(5));
  assert.equal(view.gapAt(day(28)).taskId, "long");
  assert.deepEqual(work, original);
  assert.deepEqual(
    scheduleGaps(
      dates(50),
      [work, longWait(1, 5, "left"), longWait(46, 5, "right")],
      [],
      [],
      [],
    ),
    gaps,
  );
  assert.deepEqual(scheduleGaps(dates(19), [longWait(1, 19)], [], [], []), []);
  assert.deepEqual(scheduleGaps(dates(20), [longWait(1, 20)], [], [], []), [
    ongoing(6, 15),
  ]);
});

test("其他任务、公共投入、交期、里程碑、阶段和冲突日期切断持续段", () => {
  const main = longWait(1, 50);
  const axis = dates(50);
  const split = [ongoing(6, 24), ongoing(26, 45)];
  for (const [items, phases, marks, pins] of [
    [[longWait(25, 1, "other")], [], [], []],
    [[{ ...longWait(25, 1, "support"), overhead: {} }], [], [], []],
    [[], [{ date: day(25) }], [], []],
    [[], [], [{ date: day(25) }], []],
    [[], [], [], [day(25)]],
  ])
    assert.deepEqual(
      scheduleGaps(axis, [main, ...items], phases, marks, pins),
      split,
    );
  assert.deepEqual(
    scheduleGaps(axis, [main, longWait(1, 50, "other")], [], [], []),
    [],
  );
  assert.deepEqual(
    scheduleGaps(axis, [longWait(23, 6, "other"), main], [], [], []),
    [ongoing(6, 22), ongoing(29, 45)],
  );
  assert.deepEqual(
    scheduleGaps(
      axis,
      [{ ...main, task: { ...main.task, actual: day(25) } }],
      [],
      [],
      [],
    ),
    split,
  );
  assert.deepEqual(
    scheduleGaps(axis, [{ ...main, release: day(25) }], [], [], []),
    split,
  );
});

test("工时波动、双阶段、公共投入不能压成单项持续，显示空档与持续共存", () => {
  const t = longWait(6, 50);
  for (const flag of [
    { variable: true },
    { overhead: {} },
    { task: { ...t.task, delivery: {} } },
  ]) {
    assert.deepEqual(scheduleGaps(dates(60), [{ ...t, ...flag }], [], [], []), [
      span(1, 5),
      span(56, 60),
    ]);
  }
  assert.deepEqual(scheduleGaps(dates(60), [t], [], [], []), [
    span(1, 5),
    ongoing(11, 50),
    span(56, 60),
  ]);
  const visible = dateWindow({ first: day(4), count: 70 }, {}).dates;
  const work = item(4, { days: 50, id: "normal" });
  assert.deepEqual(scheduleGaps(visible, [work], [], [], []), [
    { first: visible[5], last: visible[44], taskId: "normal" },
  ]);
  assert.deepEqual(scheduleGaps(visible.slice(10, 40), [work], [], [], []), [
    { first: visible[15], last: visible[34], taskId: "normal" },
  ]);
});

test("生成 500 组排期，逐日核对持续段归属和受保护日期", () => {
  let seed = 20261228;
  const pick = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const axis = dates(120);
  const randomDay = () => axis[pick(axis.length)];
  let checked = 0;
  for (let round = 0; round < 500; round++) {
    const jobs = Array.from({ length: 1 + pick(8) }, (_, i) => {
      const start = pick(120);
      const duration = i === 0 ? 25 + pick(96) : 1 + pick(44);
      const kind = pick(8);
      return {
        task: { id: "t" + i, delivery: kind === 0 ? {} : undefined },
        start: axis[start],
        end: axis[Math.min(119, start + duration - 1)],
        variable: kind === 1,
        overhead: kind === 2 ? {} : undefined,
      };
    });
    const pins = Array.from({ length: pick(5) }, randomDay);
    // Reference implementation: scan every task for every date, without
    // difference arrays, range indices or binary searches.
    const states = axis.map((date, i) => {
      const active = jobs.filter((t) => t.start <= date && t.end >= date);
      if (pins.includes(date)) return null;
      if (!active.length) return "";
      const [t] = active;
      if (
        active.length !== 1 ||
        t.variable ||
        t.overhead ||
        t.task.delivery ||
        axis[i - 5] < t.start ||
        axis[i + 5] > t.end ||
        i < 5 ||
        i >= axis.length - 5
      )
        return null;
      return t.task.id;
    });
    const expected = [];
    for (let start = 0; start < states.length;) {
      const taskId = states[start];
      let end = start + 1;
      while (end < states.length && states[end] === taskId) end++;
      if (taskId && end - start >= 10)
        expected.push({ first: axis[start], last: axis[end - 1], taskId });
      start = end;
    }
    const gaps = scheduleGaps(axis, jobs, [], [], pins);
    assert.deepEqual(
      gaps.filter((g) => g.taskId),
      expected,
    );
    checked += expected.length;
    let previous = "";
    for (const gap of gaps) {
      assert.ok(previous < gap.first && gap.first <= gap.last);
      previous = gap.last;
      for (let i = axis.indexOf(gap.first); i <= axis.indexOf(gap.last); i++)
        assert.equal(states[i], gap.taskId ?? "");
    }
  }
  assert.ok(checked > 100);
});
