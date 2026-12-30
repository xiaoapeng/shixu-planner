import test from "node:test";
import assert from "node:assert/strict";
import {
  dateWindow,
  delivery,
  loadStart,
  monthSpan,
  ruler,
  shiftSpan,
  zoomSpan,
  workload,
} from "../src/domain/timeline.ts";
import { add, diff, analyze } from "../src/domain/plan.ts";
import { undoShortcut, wheelAction } from "../src/ui/shortcuts.ts";

test("月度窗口按自然月移动，跨年和闰日不丢失", () => {
  assert.deepEqual(monthSpan("2028-01-31", 1), {
    first: "2028-02-01",
    count: 29,
  });
  assert.deepEqual(monthSpan("2027-01-30", -1), {
    first: "2026-12-01",
    count: 31,
  });
  assert.deepEqual(monthSpan("2099-12-31", 1), monthSpan("2099-12-01"));
});

test("平移和缩放不越界，光标所在日期保持在原位", () => {
  const span = { first: "2026-11-15", count: 165 };
  assert.equal(shiftSpan(span, 15).first, "2026-11-30");
  for (const ratio of [0, 0.1, 0.5, 0.77, 0.999]) {
    const next = zoomSpan(span, 1, ratio, 3653);
    assert.ok(next.count < span.count);
    assert.equal(
      add(next.first, Math.floor(next.count * ratio)),
      add(span.first, Math.floor(span.count * ratio)),
    );
  }
  assert.equal(shiftSpan(span, -99999).first, "2000-01-01");
  assert.equal(add(shiftSpan(span, 99999).first, 164), "2099-12-31");
  assert.equal(zoomSpan({ ...span, count: 62 }, -1, 0.5, 62).count, 62);
});

test("全局刻度按月分组，周一对齐，首尾残周不冒充整周", () => {
  const span = { first: "2026-11-15", count: 165 };
  const { bands, ticks, unit } = ruler(span, 960);
  assert.equal(unit, "week");
  assert.deepEqual(
    bands.map((t) => t.count),
    [16, 31, 31, 28, 31, 28],
  );
  assert.equal(ticks[0].label, "");
  assert.equal(ticks[1].date, "2026-11-16");
  for (const width of [195, 960, 5000]) {
    for (const count of [1, 14, 31, 165, 800, 3653, 26000]) {
      const { bands, ticks } = ruler({ ...span, count }, width);
      for (const row of [bands, ticks]) {
        let offset = 0;
        for (const t of row) {
          assert.equal(diff(t.date, span.first), offset);
          offset += t.count;
        }
        assert.equal(offset, count);
      }
    }
  }
});

test("人力月度按全组实际投入、调休和特殊可用时段计算，超载不跨日抵扣", () => {
  const person = {
    id: "u",
    rate: 1,
    windows: [{ from: "2028-02-29", to: "2028-02-29", rate: 0.5 }],
  };
  const data = {
    calendar: { "2028-02-28": false },
    people: [person],
    projects: [1, 2].map((id) => ({
      id,
      features: [
        {
          tasks: [
            {
              owner: "u",
              id: "t" + id,
              days: 1,
              rate: 0.5,
              start: "2028-02-28",
            },
          ],
        },
      ],
    })),
  };
  const model = analyze(data);
  assert.equal(model.memberNames.get("u"), "u");
  const r = workload(data, model, monthSpan("2028-02-18"))[0];
  const span = monthSpan("2028-02-18");
  const hidden = workload(
    data,
    model,
    span,
    dateWindow(span, data.calendar).dates,
  )[0];
  assert.equal(hidden.sum, r.sum);
  assert.equal(hidden.cap, r.cap);
  assert.equal(hidden.cells.at(-1).over, 0.5);
  assert.equal(r.cap, 19.5);
  assert.equal(r.sum, 1);
  assert.equal(r.cells[27].cap, 0);
  assert.equal(r.cells[28].over, 0.5);
  assert.equal(r.cells[28].cell.items.length, 2);
});

test("原生撤销组合键不抢输入焦点、组合输入、重做或按住重复事件", () => {
  const e = { key: "z", ctrlKey: true };
  assert.ok(undoShortcut(e, false));
  assert.ok(undoShortcut({ key: "Z", metaKey: true }, false));
  assert.ok(!undoShortcut(e, true));
  for (const extra of [
    { ctrlKey: false },
    { key: "s" },
    { repeat: true },
    { altKey: true },
    { shiftKey: true },
    { isComposing: true },
    { defaultPrevented: true },
  ])
    assert.ok(!undoShortcut({ ...e, ...extra }, false));
});

test("单日全局可以缩小，最大缩放时不再漂移", () => {
  const one = { first: "2027-01-04", count: 1 };
  assert.ok(zoomSpan(one, -1, 0.5, 3653).count > 1);
  assert.deepEqual(zoomSpan(one, 1, 0.5, 3653), one);
});

test("人力首屏优先展示当前双周，有空档时定位下一次投入或最近的两周", () => {
  const next = "2027-03-04",
    last = "2027-01-11",
    now = "2027-02-01";
  assert.equal(loadStart([{ day: last }, { day: next }], now), next);
  assert.equal(loadStart([{ day: last }], now), "2027-01-01");
  assert.equal(loadStart([{ day: add(now, 3) }], now), now);
  assert.equal(loadStart([], now), now);
  assert.equal(loadStart([{ day: "2027-01-04" }], "2026-12-26"), "2027-01-04");
  assert.equal(loadStart([{ day: "2027-01-02" }], "2027-01-08"), "2027-01-01");
});
test("标题交期按完整范围汇总，不把到期当成交付，排期不完整不虚报交期", () => {
  const item = (id, start, end, owner = "a") => ({
    task: { id, owner },
    start,
    end,
    project: { from: "2027-01-01", to: "2027-01-31" },
  });
  const a = item("a", "2027-01-04", "2027-01-06"),
    b = item("b", "2027-01-08", "2027-01-15");
  const summary = (list, now = "2027-01-01", conflict = false) =>
    delivery(list, conflict, now);
  assert.equal(summary([a, b]).due, b.end);
  assert.equal(summary([a, b]).label, "待开始");
  assert.equal(summary([a], a.start).label, "计划进行中");
  assert.equal(summary([a, b], "2027-01-09").label, "计划进行中");
  assert.equal(summary([a], "2027-01-07").label, "已逾期 · 待确认");
  assert.equal(summary([a], "2027-01-06").label, "今日到期");
  assert.equal(summary([a, b], a.start, true).label, "有冲突");
  assert.equal(summary([a, item("c", "", "")]).due, "");
  assert.equal(summary([a, item("c", "", "")]).label, "排期不完整");
  assert.equal(summary([item("d", "", "", "")]).label, "未指派");
  assert.equal(summary([item("e", a.start, "2027-02-01")]).label, "超周期");
  assert.equal(summary([]).due, "");
});
test("Ctrl 或 Command 加滚轮在长列表中优先缩放，普通滚动仍可浏览成员", () => {
  const e = { deltaY: 100, deltaX: 0 };
  assert.equal(wheelAction(e, false), "scroll");
  assert.equal(wheelAction(e, true), "zoom");
  assert.equal(wheelAction({ ...e, ctrlKey: true }, false), "zoom");
  assert.equal(wheelAction({ ...e, metaKey: true }, false), "zoom");
  assert.equal(wheelAction({ ...e, shiftKey: true }, false), "pan");
  assert.equal(wheelAction({ ...e, deltaX: 120 }, false), "pan");
});
test("隐藏休息日时按工作日定位、平移和缩放，保留周末补班和假日里程碑边界", () => {
  const span = { first: "2027-01-04", count: 14 };
  const cal = { "2027-01-06": false, "2027-01-09": true };
  const win = dateWindow(span, cal);
  assert.equal(win.dates.length, 10);
  assert.equal(win.dates[2], "2027-01-07");
  assert.equal(win.dates[4], "2027-01-09");
  assert.equal(win.position("2027-01-10"), 5);
  assert.equal(win.step("2027-01-05", 1), "2027-01-07");
  assert.equal(win.step("2027-01-11", -1), "2027-01-09");
  assert.equal(win.step("2027-01-10", 0), "2027-01-10");
  assert.equal(win.pan(1).first, "2027-01-05");
  assert.equal(dateWindow(win.pan(-5), cal).dates.length, 10);
  assert.equal(dateWindow(span, null).dates.length, 14);
  for (const ratio of [0.1, 0.5, 0.8]) {
    const zoomed = dateWindow(win.zoom(1, ratio, 62), cal);
    assert.equal(
      zoomed.dates[Math.floor(ratio * zoomed.dates.length)],
      win.dates[Math.floor(ratio * win.dates.length)],
    );
  }
  const { ticks } = ruler(span, 900, win.dates);
  assert.deepEqual(
    ticks.map((t) => t.date),
    win.dates,
  );
});
test("折叠空档只保留一格，左右拖动、里程碑与阶段按同一列定位", () => {
  const span = { first: "2027-01-04", count: 12 };
  const gaps = [
    { first: "2027-01-05", last: "2027-01-08" },
    { first: "2027-01-12", last: "2027-01-14" },
  ];
  const cal = { "2027-01-06": false, "2027-01-09": true };
  for (const calendar of [cal, null]) {
    const win = dateWindow(span, calendar, gaps);
    assert.deepEqual(win.dates, [
      "2027-01-04",
      "2027-01-05",
      "2027-01-09",
      ...(calendar ? [] : ["2027-01-10"]),
      "2027-01-11",
      "2027-01-12",
      "2027-01-15",
    ]);
    assert.equal(win.gapAt("2027-01-04"), undefined);
    assert.equal(win.gapAt("2027-01-09"), undefined);
    for (const gap of gaps) {
      for (let d = gap.first; d <= gap.last; d = add(d, 1)) {
        assert.equal(win.gapAt(d), gap);
        assert.equal(win.position(d), win.position(gap.first));
        assert.equal(win.visible(d), d === gap.first);
      }
    }
    win.dates.forEach((d, i) => {
      assert.equal(win.at(i), d);
      assert.equal(win.position(d), i);
      win.dates.forEach((target, j) => {
        assert.equal(win.step(d, j - i), target);
        for (const kind of ["phase", "mark"])
          assert.equal(win.marker(d, j - i, 0, kind), target);
      });
    });
    assert.equal(win.step("2027-01-07", 0), "2027-01-07");
    assert.equal(win.step("2027-01-07", -1), "2027-01-04");
    assert.equal(win.step("2027-01-07", 1), "2027-01-09");
  }
});

test("平移和缩放保留折叠列首尾和光标锚点，恢复全局时保留自然日期", () => {
  const span = { first: "2027-01-04", count: 19 };
  const gaps = [
    { first: "2027-01-04", last: "2027-01-08" },
    { first: "2027-01-18", last: "2027-01-22" },
  ];
  const full = { first: "2027-01-01", count: 31 };
  for (const calendar of [null, {}]) {
    const win = dateWindow(span, calendar, gaps);
    assert.equal(
      win.at(win.dates.length),
      calendar ? "2027-01-25" : "2027-01-23",
    );
    for (const n of [-4, -1, 1, 4]) {
      const next = dateWindow(win.pan(n), calendar, gaps);
      assert.deepEqual(next.dates, win.dates.map((_, i) => win.at(i + n)));
    }
    for (const ratio of [0, 0.2, 0.5, 0.9, 1]) {
      const pick = (dates) =>
        dates[Math.min(dates.length - 1, Math.floor(dates.length * ratio))];
      const zoom = win.zoom(1, ratio, full.count, full, 2);
      const next = dateWindow(zoom, calendar, gaps);
      assert.equal(next.dates.length, Math.round(win.dates.length / 2));
      assert.equal(pick(next.dates), pick(win.dates));
      if (ratio === 1)
        assert.equal(add(zoom.first, zoom.count - 1), gaps[1].last);
      assert.deepEqual(win.zoom(-1, ratio, full.count, full, 0.1), full);
    }
  }
});

test("折叠边界和极端手势不会越过允许年份，整窗一格仍可缩小", () => {
  for (const first of ["2000-01-01", "2099-12-22"]) {
    const span = { first, count: 10 };
    const gap = { first, last: add(first, 9) };
    const win = dateWindow(span, null, [gap]);
    assert.deepEqual(win.dates, [first]);
    assert.equal(win.step(first, -99999), "2000-01-01");
    assert.equal(win.step(first, 99999), "2099-12-31");
    assert.deepEqual(win.zoom(1, 0.5, 31, undefined, 20), span);
    assert.ok(win.zoom(-1, 0.5, 31).count > span.count);
    for (const n of [-99999, 99999]) {
      const next = win.pan(n);
      assert.ok(next.first >= "2000-01-01");
      assert.ok(add(next.first, next.count - 1) <= "2099-12-31");
    }
  }
});

test("整段休假、年界、月度人力和全局刻度能处理隐藏日", () => {
  const empty = { first: "2027-01-02", count: 2 };
  const win = dateWindow(empty, {});
  assert.deepEqual(win.dates, []);
  assert.deepEqual(ruler(empty, 900, win.dates).ticks, []);
  assert.equal(win.pan(2).first, "2027-01-04");
  for (const first of ["2000-01-01", "2026-11-15", "2099-07-01"]) {
    const span = { first, count: 165 },
      w = dateWindow(span, {});
    for (const width of [220, 900]) {
      const { bands, ticks } = ruler(span, width, w.dates);
      for (const row of [bands, ticks])
        assert.equal(
          row.reduce((n, t) => n + t.count, 0),
          w.dates.length,
        );
    }
    for (const n of [-500, 500]) {
      const next = w.pan(n);
      assert.ok(
        next.first >= "2000-01-01" &&
          add(next.first, next.count - 1) <= "2099-12-31",
      );
    }
  }
});

test("阶段起点和里程碑在周末边界按屏幕列移动，显示全部日期后可直接选周六", () => {
  const span = monthSpan("2027-01-04");
  const win = dateWindow(span, {});
  assert.equal(win.marker("2027-01-08", 1, 0, "mark"), "2027-01-11");
  assert.equal(win.marker("2027-01-09", 0, 0, "mark"), "2027-01-09");
  assert.equal(win.marker("2027-01-09", 1, 0, "mark"), "2027-01-11");
  assert.equal(win.marker("2027-01-09", -1, 0, "mark"), "2027-01-08");
  assert.equal(win.marker("2027-01-09", 1, 0, "phase"), "2027-01-12");
  assert.equal(
    dateWindow(span, null).marker("2027-01-08", 1, 0, "mark"),
    "2027-01-09",
  );
});

test("连续缩小到项目全局后停止，继续滚动不增加空白也不漂移", () => {
  const full = { first: "2026-11-15", count: 165 };
  for (const calendar of [null, {}, { "2027-01-06": false }]) {
    let span = monthSpan("2027-01-18");
    for (let n = 0; n < 20; n++) {
      const next = dateWindow(span, calendar).zoom(-1, 0.1, full.count, full);
      assert.ok(next.count >= span.count && next.count <= full.count);
      span = next;
    }
    assert.deepEqual(span, full);
    assert.deepEqual(
      dateWindow(full, calendar).zoom(-1, 0.9, full.count, full),
      full,
    );
    assert.ok(
      dateWindow(full, calendar).zoom(1, 0.9, full.count, full).count <
        full.count,
    );
  }
});

test("短项目不会因月份比项目长而反向缩放，密集项能放大到实际日期", async () => {
  const full = { first: "2027-01-04", count: 4 },
    month = monthSpan(full.first);
  assert.deepEqual(
    dateWindow(month, null).zoom(-1, 0.5, full.count, full),
    month,
  );
  assert.deepEqual(
    dateWindow(month, null).zoom(1, 0.5, full.count, full).count,
    23,
  );
  const { detailSpan } = await import("../src/domain/timeline.ts");
  const next = detailSpan("2027-01-04", "2027-01-21", 165);
  assert.ok(
    next.count < 165 &&
      next.first < "2027-01-04" &&
      add(next.first, next.count - 1) > "2027-01-21",
  );
  assert.ok(detailSpan("2000-01-01", "2001-01-01", 31).count < 31);
});

test("仅项目周期将缩放、平移和自然月限制在起止日期内，单日项目不会溢出", async () => {
  const { withinPeriod } = await import("../src/domain/timeline.ts");
  const period = { first: "2027-01-04", count: 25 };
  assert.deepEqual(withinPeriod(monthSpan(period.first), period), period);
  assert.deepEqual(withinPeriod({ first: "2026-12-01", count: 7 }, period), {
    first: "2027-01-04",
    count: 7,
  });
  assert.deepEqual(withinPeriod({ first: "2027-01-26", count: 7 }, period), {
    first: "2027-01-22",
    count: 7,
  });
  const day = { first: "2028-02-29", count: 1 };
  assert.deepEqual(withinPeriod(period, day), day);
});

test("限制周期后，自然月与项目取交集，不把相邻月份填到空白处", async () => {
  const { withinPeriod } = await import("../src/domain/timeline.ts");
  const period = { first: "2027-01-26", count: 16 };
  assert.deepEqual(withinPeriod(monthSpan("2027-01-30"), period, true), {
    first: "2027-01-26",
    count: 6,
  });
  assert.deepEqual(withinPeriod(monthSpan("2027-02-04"), period, true), {
    first: "2027-02-01",
    count: 10,
  });
});

test("双指按距离比例缩放，保留指间工作日，支持缩回原位和项目上下限", () => {
  const span = { first: "2027-01-04", count: 12 };
  const period = { first: "2027-01-01", count: 31 };
  for (const cal of [null, {}]) {
    const win = dateWindow(span, cal);
    for (const anchor of [0, 0.33, 0.5, 0.81, 1]) {
      const next = dateWindow(win.zoom(1, anchor, 31, period, 2), cal);
      const pick = (dates) =>
        dates[Math.min(dates.length - 1, Math.floor(dates.length * anchor))];
      assert.equal(next.dates.length, Math.round(win.dates.length / 2));
      assert.equal(pick(next.dates), pick(win.dates));
      assert.equal(
        dateWindow(win.zoom(1, anchor, 31, period, 100), cal).dates.length,
        3,
      );
      assert.deepEqual(win.zoom(-1, anchor, 31, period, 0.1), period);
      assert.deepEqual(win.zoom(1, anchor, 31, period, 1), span);
    }
  }
});

test("重做支持 Mac 和 Windows，原生文本、输入法、重复或已有处理器时不接管", async () => {
  const { redoShortcut } = await import("../src/ui/shortcuts.ts");
  const redo = { key: "Z", metaKey: true, shiftKey: true };
  assert.ok(redoShortcut(redo, false, "MacIntel"));
  assert.ok(redoShortcut({ key: "y", ctrlKey: true }, false, "Win32"));
  assert.ok(
    redoShortcut(
      { key: "z", ctrlKey: true, shiftKey: true },
      false,
      "Linux x86_64",
    ),
  );
  assert.equal(redoShortcut(redo, true, "MacIntel"), false);
  const ctrlShiftZ = { key: "z", ctrlKey: true, shiftKey: true };
  const ctrlY = { key: "y", ctrlKey: true };
  assert.equal(redoShortcut(ctrlShiftZ, false, "Win32"), false);
  assert.equal(redoShortcut(ctrlShiftZ, false, "MacIntel"), false);
  assert.equal(redoShortcut(ctrlY, false, "MacIntel"), false);
  assert.equal(redoShortcut(ctrlY, false, "Linux x86_64"), false);
  for (const extra of [
    { key: "y" },
    { isComposing: true },
    { defaultPrevented: true },
    { altKey: true },
    { repeat: true },
    { shiftKey: false },
  ]) {
    assert.equal(redoShortcut({ ...redo, ...extra }, false, "MacIntel"), false);
  }
});
