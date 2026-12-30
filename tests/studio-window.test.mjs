import assert from "node:assert/strict";
import test from "node:test";
import { monthSpan } from "../src/domain/timeline.ts";
import { add, diff } from "../src/domain/plan.ts";
import {
  studioWindow,
  centred,
  intervalDay,
  rowInterval,
  studioColumnCount,
  studioPreset,
} from "../src/ui/studio/studioWindow.ts";

const january = monthSpan("2027-01-01");
const span = (first, last) => ({ first, count: diff(last, first) + 1 });
test("概览任务条两端按最近日期放大，像素取整不把末端送回开工日", () => {
  const win = studioWindow(span("2027-01-01", "2028-12-31"), null);
  const cell = 112 / win.dates.length;
  const from = "2027-01-04",
    to = "2027-06-18";
  const bar = rowInterval(win, from, to, cell);
  assert.equal(intervalDay(win, from, to, cell, Math.ceil(bar.right)), to);
  assert.equal(intervalDay(win, from, to, cell, -1), from);
  assert.equal(intervalDay(win, from, to, cell, cell * 31.5), "2027-02-01");
  assert.equal(intervalDay(win, from, to, cell), from);
  assert.equal(intervalDay(win, "2026-12-28", to, cell), win.first);
  assert.equal(intervalDay(win, from, "2029-01-01", cell, 113), win.last);
});
test("短项目缩放上限按实际列数计算，包含补班和全休回退", () => {
  const fit = span("2027-01-04", "2027-01-08");
  const window = span("2027-01-01", "2027-01-06");
  assert.equal(studioColumnCount(window, {}), 4);
  assert.equal(studioColumnCount(fit, {}), 5);
  const win = studioWindow(window, {});
  assert.deepEqual(win.zoom(-1, 0.5, fit.count, fit), fit);
  const withWeekend = span("2027-01-04", "2027-01-10");
  const later = studioWindow(span("2027-01-11", "2027-01-14"), {});
  assert.deepEqual(
    later.zoom(-1, 0.5, withWeekend.count, withWeekend),
    withWeekend,
  );
  assert.deepEqual(
    later.zoom(-1, 0.5, 3, { first: fit.first, count: 3 }),
    span("2027-01-11", "2027-01-14"),
  );
  for (const calendar of [
    null,
    {},
    { "2027-01-02": true },
    { "2027-01-04": false },
  ]) {
    for (const interval of [window, fit, span("2027-01-02", "2027-01-03")]) {
      assert.equal(
        studioColumnCount(interval, calendar),
        studioWindow(interval, calendar).dates.length,
      );
    }
  }
});

test("横滚后的缩放锚点恰好落在新列边界时归入右侧日期", () => {
  const win = studioWindow({ first: "2027-01-19", count: 4 }, {});
  const width = 21 * 34,
    scroll = 408,
    plot = 147;
  for (const x of [48.999, 49, 49.001]) {
    const ratio = (scroll + x) / width;
    const local = (ratio * width - scroll) / plot;
    const next = studioWindow(win.zoom(1, local, 31), {});
    assert.equal(next.dates[Math.floor(x / 49)], "2027-01-20");
  }
});

test("缩小跨双休的周视图应增加可见工作日，不只加上隐藏的周末", () => {
  const fit = span("2027-01-04", "2027-01-13");
  const week = studioWindow(span("2027-01-03", "2027-01-09"), {});
  const next = studioWindow(week.zoom(-1, 0.5, fit.count, fit), {});
  assert.equal(next.dates.length, 7);
  assert.equal(next.dates[3], week.dates[2]);
  assert.deepEqual(next.zoom(-1, 0.5, fit.count, fit), fit);
});

test("月末放大与跨月平移按工作日定位，保留补班和停工", () => {
  const calendar = { "2027-01-30": true, "2027-02-01": false };
  const bounds = span("2027-01-01", "2027-05-31");
  const win = studioWindow(january, calendar);
  const end = win.dates.at(-1);
  assert.equal(end, "2027-01-30");
  const moved = studioWindow(win.pan(1), calendar);
  assert.equal(moved.dates.at(-1), "2027-02-02");
  const next = studioWindow(
    moved.zoom(1, 0.83, bounds.count, bounds),
    calendar,
  );
  const pointer = (w) => w.dates[Math.floor(0.83 * w.dates.length)];
  assert.equal(pointer(next), pointer(moved));
  assert.ok(next.dates.length < moved.dates.length);
  assert.deepEqual(win.zoom(-1, 0.5, bounds.count, bounds, 0.05), bounds);
});
test("日、周、月保持跨年锚点，全局包含项目外里程碑", () => {
  const period = span("2026-11-01", "2027-05-31");
  const sizes = ["日", "周", "月", "全局"].map((mode) => {
    const frame = studioPreset(mode, "2026-12-31", period);
    const last = add(frame.first, frame.count - 1);
    assert.ok(frame.first <= "2026-12-31" && last >= "2027-01-04");
    if (mode === "全局") assert.deepEqual(frame, period);
    return frame.count;
  });
  assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2] && sizes[2] < sizes[3]);
  assert.equal(centred("2000-01-01", 7).first, "2000-01-01");
  assert.equal(centred("2099-12-31", 7).first, "2099-12-25");
});
test("全部休息时保留日期入口，区间外任务不吸附，亚像素任务仍可见", () => {
  const closed = studioWindow(span("2027-01-30", "2027-01-31"), {});
  assert.deepEqual(closed.dates, ["2027-01-30", "2027-01-31"]);
  const win = studioWindow(span("2027-01-29", "2027-02-03"), {});
  assert.equal(rowInterval(win, "2027-02-07", "2027-02-09", 20), null);
  const weekend = rowInterval(win, "2027-01-30", "2027-01-31", 40);
  assert.ok(weekend.x <= 40 && weekend.right >= 40);
  const tiny = rowInterval(win, "2027-02-01", "2027-02-01", 0.2);
  assert.ok(tiny.right > tiny.x);
  const crossed = rowInterval(win, "2027-01-28", "2027-02-01", 42);
  assert.deepEqual(
    [crossed.start, crossed.end, crossed.x, crossed.right],
    [false, true, 4, 80],
  );
});
test("全休窗口缩放后仍保留指针下的日期，允许主动恢复仅工作日", () => {
  const start = "2027-01-28";
  const calendar = Object.fromEntries(
    Array.from({ length: 7 }, (_, i) => [add(start, i), false]),
  );
  const window = studioWindow({ first: start, count: 7 }, calendar);
  const wider = window.zoom(-1, 0, 80);
  assert.equal(studioWindow(wider, calendar).dates[0], start);
  assert.equal(studioWindow(window.pan(1), calendar).dates[0], "2027-01-29");
  assert.equal(
    studioWindow({ first: wider.first, count: wider.count }, calendar).dates[0],
    "2027-02-04",
  );
});

test("全休月首尾进入日视图，邻月工作日不挤掉目标日期", () => {
  const calendar = Object.fromEntries(
    Array.from({ length: 31 }, (_, i) => [add(january.first, i), false]),
  );
  for (const date of ["2027-01-01", "2027-01-31"]) {
    const daily = studioPreset("日", date, january, calendar);
    const view = studioWindow(daily, calendar);
    assert.ok(view.dates.includes(date));
    assert.equal(view.dates.length, 7);
  }
  const working = studioPreset("日", "2027-02-02", january, calendar);
  assert.equal(studioWindow(working, calendar).dates[0], "2027-02-01");
});
