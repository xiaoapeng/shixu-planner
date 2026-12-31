import test from "node:test";
import assert from "node:assert/strict";
import { add, diff } from "../src/domain/calendar.ts";
import { dateWindow } from "../src/domain/timeline.ts";
import {
  studioMarks,
  markerLabels,
  deadlineLayout,
  phaseBands,
  scaleTicks,
  lowestBalance,
} from "../src/ui/studio/scale.ts";

test("沉浸表头跨年压缩休息日，保留范围内每个里程碑的原日期", () => {
  const first = "2026-12-26",
    last = "2027-01-10";
  const days = dateWindow({ first, count: 16 }, {}).dates;
  const marks = [
    "2027-01-11",
    last,
    "2027-01-02",
    "2027-01-04",
    "2027-01-03",
    "2026-12-25",
    first,
  ].map((date, id) => ({ date, id }));
  const groups = studioMarks(marks, days, first, last);
  assert.deepEqual(
    groups.get(0).map((m) => m.date),
    [first],
  );
  assert.deepEqual(
    groups.get(5).map((m) => m.date),
    ["2027-01-02", "2027-01-03", "2027-01-04"],
  );
  assert.deepEqual(
    groups.get(days.length).map((m) => m.date),
    [last],
  );
  assert.equal(groups.size, 3);
  const calendarDays = dateWindow({ first, count: 16 }, null).dates;
  assert.equal(studioMarks(marks, calendarDays, first, last).size, 5);
});

test("月末休息日里程碑位于轴末边界，与最后工作日的标记分开", () => {
  const first = "2027-01-01",
    last = "2027-01-31";
  const days = dateWindow({ first, count: 31 }, {}).dates;
  const marks = [{ date: "2027-01-29" }, { date: last }];
  const groups = studioMarks(marks, days, first, last);
  assert.deepEqual([...groups.keys()], [20, 21]);
  const labels = markerLabels(groups, days, 43);
  assert.deepEqual(
    labels.flatMap((label) => label.marks),
    marks,
  );
  const single = markerLabels(
    studioMarks([marks[1]], days, first, last),
    days,
    43,
  );
  assert.equal(single[0].showDate, true);
  assert.equal(single[0].left + single[0].width, days.length * 43);
});

test("月末工作日里程碑向左避让时标明真实日期，日期线留在原列", () => {
  const first = "2027-01-01",
    last = "2027-01-31";
  const mark = { date: "2027-01-29", name: "上线" };
  for (const calendar of [{}, null]) {
    const days = dateWindow({ first, count: 31 }, calendar).dates;
    const groups = studioMarks([mark], days, first, last);
    const index = days.indexOf(mark.date);
    for (const cell of [30, 34, 43.5, 80, 100]) {
      const [label] = markerLabels(groups, days, cell);
      assert.equal(label.showDate, calendar !== null && cell < 80);
      assert.equal(label.marks[0].date, mark.date);
      assert.deepEqual([...groups.keys()], [index]);
    }
  }
});

test("拥挤的里程碑标签合并后互不遮挡，首尾在轴内且可查全部原始标记", () => {
  const days = dateWindow({ first: "2027-01-01", count: 31 }, null).dates;
  const marks = days.flatMap((date) => [{ date }, { date }]);
  const groups = studioMarks(marks, days, days[0], days.at(-1));
  for (const cell of [0.9, 4.5, 20, 30, 34, 87]) {
    const labels = markerLabels(groups, days, cell);
    assert.deepEqual(
      labels.flatMap((label) => label.marks),
      marks,
    );
    let stop = 0;
    for (const { left, width } of labels) {
      assert.ok(left >= stop - 1e-6 && width > 0);
      stop = left + width;
    }
    assert.ok(stop <= cell * days.length + 1e-6);
  }
});

test("单个隐藏的周日截止标签紧邻时间轴边界，不为额外日期预留位置", () => {
  const first = "2027-01-03",
    last = "2027-01-31";
  const days = dateWindow({ first, count: 29 }, {}).dates;
  for (const width of [102, 147, 904]) {
    for (const date of [first, last]) {
      const [line] = deadlineLayout(
        [date],
        days,
        width / days.length,
        first,
        last,
      );
      const center = line.label.left + line.label.width / 2;
      assert.ok(Math.abs(center - (date === first ? 0 : width)) <= 32.001);
    }
  }
});

test("月末单个隐藏截止避开最后工作日的上下连线，截止线留在日期边界", () => {
  const first = "2027-01-01",
    last = "2027-01-31";
  const days = dateWindow({ first, count: 31 }, {}).dates;
  for (const width of [
    102, 147, 522, 904, 1094, 1224, 1374, 1524, 1724, 2048,
  ]) {
    const cell = width / days.length;
    const port = width - cell + 12 * Math.min(1, cell / 34);
    for (const bottom of [[], [port]]) {
      const [line] = deadlineLayout([last], days, cell, first, last, {
        top: [port],
        bottom,
      });
      assert.ok(Math.abs(line.left - width + 2) < 0.001);
      const { left, width: slot, below } = line.label;
      assert.ok(left >= 0 && left + slot <= width + 0.001);
      if (!below || bottom.length)
        assert.ok(
          Math.abs(left + slot / 2 - port) >= slot / 2 + 7.99,
          String(width),
        );
    }
  }
});

test("折叠行月底两个截止日期均可见，月末标签避开上下同日进出的依赖", () => {
  const first = "2027-01-01",
    last = "2027-01-31";
  const days = dateWindow({ first, count: 31 }, {}).dates;
  const dates = ["2027-01-24", last];
  for (const width of [600, 604, 624, 680, 904, 1094]) {
    const cell = width / days.length;
    const port = width - 2 * cell + 12 * Math.min(1, cell / 34);
    const lines = deadlineLayout(dates, days, cell, first, last, {
      top: [port],
      bottom: [port],
    });
    assert.ok(Math.abs(lines[1].left - width + 2) < 0.001);
    const [a, b] = lines.map((line) => line.label);
    assert.deepEqual(
      [a.dates, b.dates],
      dates.map((date) => [date]),
    );
    assert.ok(
      a.left >= 0 && a.left < b.left && b.left + b.width <= width + 0.001,
    );
    if (a.below === b.below) assert.ok(a.left + a.width <= b.left);
    for (const label of [a, b]) {
      const center = label.left + label.width / 2;
      assert.ok(
        Math.abs(center - port) >= label.width / 2 + 7.99,
        String(width),
      );
    }
  }
});

test("折叠批次保留各截止线，合并相邻的隐藏日期标签且不超出时间轴", () => {
  const first = "2027-01-01",
    last = "2027-01-31";
  const dates = ["10", "17", "24", "31"].map((d) => "2027-01-" + d);
  for (const calendar of [{}, null]) {
    const days = dateWindow({ first, count: 31 }, calendar).dates;
    for (const width of [102, 112, 147, 172, 243, 468, 904]) {
      const cell = width / days.length;
      const lines = deadlineLayout(dates, days, cell, first, last);
      assert.deepEqual(
        lines.flatMap((l) => l.dates),
        dates,
      );
      for (const [i, line] of lines.entries()) {
        const end = days.filter((d) => d <= dates[i]).length * cell;
        assert.ok(Math.abs(line.left - end) <= 2.001);
      }
      const labels = lines.flatMap((l) => (l.label ? [l.label] : []));
      assert.deepEqual(
        labels.flatMap((l) => l.dates),
        calendar ? dates : [],
      );
      if (calendar && width === 904) assert.equal(labels.length, 4);
      if (calendar && width === 147) assert.equal(labels.length, 1);
      let stop = 0;
      for (const label of labels) {
        assert.ok(label.left >= stop && label.width > 0);
        stop = label.left + label.width;
      }
      assert.ok(stop <= width + 0.001);
    }
  }
});

test("上下同日进出依赖的折叠行，截止标签在本行空位留出可点区域", () => {
  const first = "2027-01-01",
    last = "2027-01-31";
  const dates = ["10", "17", "24"].map((day) => "2027-01-" + day);
  const days = dateWindow({ first, count: 31 }, {}).dates;
  for (const width of [102, 112, 126, 147, 175, 260, 904]) {
    const cell = width / days.length;
    const endpoint = (6 + 12 / 34) * cell;
    const ports = { top: [endpoint], bottom: [endpoint] };
    const lines = deadlineLayout(dates, days, cell, first, last, ports);
    const labels = lines.flatMap(({ label }) => (label ? [label] : []));
    let stop = 0;
    for (const label of labels) {
      assert.ok(label.left >= stop);
      assert.ok(Math.abs(label.left + label.width / 2 - endpoint) >= 14);
      stop = label.left + label.width;
    }
    assert.ok(stop <= width + 0.001);
  }
});

test("区间截在阶段中间，隐藏的全天休息阶段与周边阶段都能核对", () => {
  const days = ["2027-01-08", "2027-01-11", "2027-01-12"];
  const phases = [
    { from: "2026-12-11", to: "2026-12-30" },
    { from: "2026-12-31", to: "2027-01-08" },
    { from: "2027-01-09", to: "2027-01-10" },
    { from: "2027-01-11", to: "2027-01-11" },
  ];
  for (const cell of [3, 30, 55]) {
    const bands = phaseBands(phases, days, cell, days[0], days.at(-1));
    assert.deepEqual(
      bands.flatMap((b) => b.phases),
      phases.slice(1),
    );
    assert.equal(
      bands.reduce((sum, b) => sum + b.count, 0),
      days.length,
    );
    assert.ok(bands.every((b) => b.count > 0));
  }
});

test("全局查看周期外里程碑时，短阶段不会被延长到阶段外", () => {
  const first = "2027-01-01",
    last = "2027-04-10";
  const days = dateWindow({ first, count: 100 }, {}).dates;
  const day = days[1];
  const phases = [{ from: day, to: day, name: "验收" }];
  assert.deepEqual(
    phaseBands(phases, days, 8, first, last).map(({ count, color }) => [
      count,
      color,
    ]),
    [
      [1, 4],
      [1, 0],
      [days.length - 2, 4],
    ],
  );
});

test("阶段全在隐藏的周末时，与同日里程碑共用边界，不占用前后工作日", () => {
  const from = "2027-01-30",
    to = "2027-01-31";
  const phases = [{ from, to, name: "周末验收" }];
  const marks = ["2027-01-04", from, "2027-02-10"].map((date) => ({ date }));
  for (const [first, last] of [
    ["2027-01-04", "2027-02-10"],
    [from, "2027-02-10"],
    ["2027-01-04", to],
  ]) {
    const span = { first, count: diff(last, first) + 1 };
    for (const calendar of [{}, null, { [from]: true }]) {
      const days = dateWindow(span, calendar).dates;
      const marksAt = studioMarks(marks, days, first, last);
      const offset = days.filter((d) => d < from).length;
      assert.deepEqual(marksAt.get(offset), [marks[1]]);
      const count = days.filter((d) => d >= from && d <= to).length;
      for (const cell of [4, 29.5, 88]) {
        const bands = phaseBands(phases, days, cell, first, last);
        assert.deepEqual(
          bands.filter((b) => b.phases.length),
          [{ offset, count, color: count ? 0 : 4, phases }],
        );
        assert.deepEqual(
          bands.flatMap((b) => days.slice(b.offset, b.offset + b.count)),
          days,
        );
      }
    }
  }
});

test("跨月、跨年与百年视图分组覆盖所有可见日期，刻度数量随可用像素变化", () => {
  const first = "2000-01-01";
  for (const count of [7, 57, 366, 1000, diff("2099-12-31", first) + 1]) {
    const last = add(first, count - 1);
    for (const calendar of [null, {}]) {
      const days = dateWindow({ first, count }, calendar).dates;
      for (const width of [110, 348, 1080]) {
        const cell = Math.min(29, width / days.length);
        const ticks = scaleTicks(days, cell, first, last);
        let next = 0;
        for (const { offset, count, date, last } of ticks) {
          assert.equal(offset, next);
          assert.equal(date, days[offset]);
          assert.equal(last, days[offset + count - 1]);
          next += count;
        }
        assert.equal(next, days.length);
        assert.ok(ticks.length <= Math.ceil(width / 42));
      }
    }
  }
});

test("紧凑刻度取最低单日余量，缺口不被其他日抵消，跳过休息日并计入补班", () => {
  const days = dateWindow({ first: "2027-01-04", count: 14 }, null).dates;
  const [week1, week2] = scaleTicks(days, 12, days[0], days.at(-1));
  assert.equal(week2.date, "2027-01-11");
  const values = [1, 0.8, 0.7, 0.8, 1, 0, 0, 1, -0.01, 1, -0.35, 1, 0, 0];
  assert.deepEqual(lowestBalance(week2, days, values, {}), {
    day: "2027-01-14",
    value: -0.35,
  });
  assert.deepEqual(lowestBalance(week1, days, values, {}), {
    day: "2027-01-06",
    value: 0.7,
  });
  assert.deepEqual(lowestBalance(week1, days, values, { "2027-01-09": true }), {
    day: "2027-01-09",
    value: 0,
  });
  assert.equal(
    lowestBalance({ offset: 5, count: 2 }, days, values, {}),
    undefined,
  );
});
