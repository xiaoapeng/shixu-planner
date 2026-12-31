import assert from "node:assert/strict";
import test from "node:test";
import {
  includeStudioFit,
  studioAtZoom,
  studioWindow,
} from "../src/ui/studio/studioWindow.ts";

const fit = { first: "2027-01-01", count: 90 };
test("翻月和跳转时保留手动选取的日、周、月、全局范围", () => {
  for (const date of ["2027-01-01", "2028-02-29", "2099-12-31", "2000-01-01"]) {
    for (const [scale, count] of [["日", 7], ["周", 35]]) {
      const next = studioAtZoom(scale, date, fit, {});
      const win = studioWindow(next, {});
      assert.equal(next.count, count);
      assert.ok(win.first <= date && date <= win.last);
      assert.ok(win.first >= "2000-01-01" && win.last <= "2099-12-31");
    }
  }
  assert.deepEqual(studioAtZoom("月", "2028-02-29", fit, {}), {
    first: "2028-01-01", count: 91,
  });
  assert.deepEqual(studioAtZoom("全局", "2099-12-31", fit, {}), fit);
});

test("自定义缩放按可见列平移，调休、月末与年界均可定位", () => {
  for (const calendar of [null, {}, {
    "2027-01-30": true, "2027-02-01": false, "2099-12-31": false,
  }]) {
    for (const date of [
      "2027-01-30", "2027-02-01", "2027-02-02", "2000-01-01", "2099-12-31",
    ]) {
      for (const columns of [3, 4, 17, 22, 79]) {
        const span = studioAtZoom(columns, date, fit, calendar);
        const win = studioWindow(span, calendar);
        assert.equal(win.dates.length, columns);
        assert.ok(win.first <= date && date <= win.last);
        assert.ok(win.first >= "2000-01-01" && win.last <= "2099-12-31");
      }
    }
  }
});

test("全局扩展保留已对齐两端，重新选择全局按最新计划适配", () => {
  const earlier = { first: "2026-12-29", count: 5 };
  const later = { first: "2027-05-01", count: 3 };
  const extended = includeStudioFit(includeStudioFit(fit, earlier), later);
  assert.equal(extended.first, earlier.first);
  assert.equal(studioWindow(extended, null).last, "2027-05-03");
  assert.equal(includeStudioFit(extended, fit), extended);
  assert.equal(studioAtZoom("全局", "2027-01-01", fit, {}), fit);
});
