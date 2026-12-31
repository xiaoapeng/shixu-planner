import assert from "node:assert/strict";
import test from "node:test";
import { dateWindow } from "../src/domain/timeline.ts";
import { readZoom, restoreSpan, writeZoom } from "../src/ui/zoomPreferences.ts";

function storage(t, name, value) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, name, prior);
    else delete globalThis[name];
  });
}

function memory() {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: (key) => items.delete(key),
  };
}

test("缩放只迁移当前账号的旧标签设置，刷新后以账号偏好为准", (t) => {
  const local = memory();
  const tab = memory();
  storage(t, "localStorage", local);
  storage(t, "sessionStorage", tab);
  const previous = 'sx-studio-["admin","group","project"]';
  tab.setItem("sx-zoom:" + previous, "周");
  assert.equal(readZoom("guest", "studio", previous), undefined);
  assert.equal(readZoom("admin", "studio", previous), "周");
  assert.equal(tab.getItem("sx-zoom:" + previous), null);
  assert.equal(readZoom("admin", "studio"), "周");
  writeZoom("admin", "studio", 17);
  tab.setItem("sx-zoom:" + previous, "日");
  assert.equal(readZoom("admin", "studio", previous), 17);
  assert.equal(readZoom("admin", "schedule"), undefined);
  assert.equal(readZoom("guest", "studio"), undefined);
});

test("越界、未知和未命名账号的缩放均不覆盖原偏好", (t) => {
  const local = memory();
  storage(t, "localStorage", local);
  for (const [page, max] of [
    ["schedule", 36525],
    ["workload", 62],
    ["studio", 36525],
    ["allocation", 14],
    ["repair", 10],
  ]) {
    assert.equal(writeZoom("user", page, max), true);
    for (const invalid of [2, 3.5, max + 1, "未知", "2027-01-04", "1e1"]) {
      assert.equal(writeZoom("user", page, invalid), false);
      assert.equal(readZoom("user", page), max);
    }
    assert.equal(writeZoom("", page, 3), false);
    local.setItem("sx-zoom:" + JSON.stringify(["user", page]), "NaN");
    assert.equal(readZoom("user", page), undefined);
  }
});

test("浏览器存储不可用时不阻断时间轴", (t) => {
  function deny() {
    throw new Error("storage unavailable");
  }
  const blocked = { getItem: deny, setItem: deny };
  storage(t, "localStorage", blocked);
  storage(t, "sessionStorage", blocked);
  assert.equal(readZoom("u", "studio", 'sx-studio-["u","g","p"]'), undefined);
  assert.equal(writeZoom("u", "schedule", "月"), false);
});

test("自定义缩放按可见列恢复，尊重调休、项目周期与年界", () => {
  const calendar = { "2027-01-04": false, "2027-01-09": true };
  const initial = restoreSpan("2027-01-04", 5, calendar, 90);
  assert.deepEqual(initial, { first: "2027-01-04", count: 6 });
  assert.equal(dateWindow(initial, calendar).dates.length, 5);
  const final = restoreSpan("2099-12-30", 10, {}, 62);
  assert.equal(dateWindow(final, {}).dates.at(-1), "2099-12-31");
  assert.equal(dateWindow(final, {}).dates.length, 10);
  assert.equal(restoreSpan("2027-01-04", 10, {}, 5).count, 5);
  assert.equal(restoreSpan("2027-01-04", 10, null, 62).count, 10);
});
