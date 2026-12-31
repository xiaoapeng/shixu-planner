// Node >=24.2. Run node --experimental-strip-types tests/qa/studio-perf-touchrestore.mjs
// CPU-only synthetic benchmark. The axis callback below mirrors the visible
// slice in StudioAxis.tsx, without React, painting, layout or real auto-scroll.
import assert from "node:assert/strict";
import {
  studioWindow,
  studioColumnCount,
} from "../../src/ui/studio/studioWindow.ts";
import { zoomColumn } from "../../src/domain/timeline.ts";
import { add, diff, natural } from "../../src/domain/calendar.ts";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { startTouch } from "../../src/ui/touch.ts";

const full = { first: "2027-01-01", count: 3652 };
const max = { first: "2000-01-01", count: 36525 };
function fixture(fit, n) {
  const raw = sample(),
    p = raw.projects[0];
  raw.projects = [p];
  raw.calendar = {};
  const marks =
    fit === max
      ? [
          { id: "min", name: "始", date: "2000-01-01", color: 0 },
          { id: "max", name: "末", date: "2099-12-31", color: 1 },
        ]
      : [];
  Object.assign(p, {
    from: full.first,
    to: add(full.first, full.count - 1),
    marks,
    phases: [],
    features: [],
    rootTasks: [
      {
        id: "a",
        name: "条目",
        days: 1,
        rate: 1,
        start: "2027-01-04",
        owner: "p0",
      },
    ],
  });
  for (let i = 0; i < n; i++) {
    const date = add(fit.first, i);
    raw.calendar[date] = natural(date); // explicit weekdays, identical geometry
  }
  console.log(
    JSON.stringify({ fit, n, bytes: Buffer.byteLength(JSON.stringify(raw)) }),
  );
  return validate(raw).calendar;
}

function measure(label, calendar, fn) {
  const expected = fn(calendar);
  const times = Array.from({ length: 3 }, () => {
    const t = process.threadCpuUsage();
    const actual = fn(calendar);
    const { user, system } = process.threadCpuUsage(t);
    assert.deepEqual(actual, expected);
    return (user + system) / 1000;
  });
  // Count in an independent pass, excluding Proxy overhead from timings.
  let reads = 0,
    scans = 0;
  const counted = new Proxy(calendar, {
    get(o, k) {
      reads++;
      return o[k];
    },
    ownKeys(o) {
      scans++;
      return Reflect.ownKeys(o);
    },
  });
  assert.deepEqual(fn(counted), expected);
  if (label !== "pinch-out-5args") assert.equal(scans, 0, label);
  const ms = +times.sort((a, b) => a - b)[1].toFixed(3);
  console.log(JSON.stringify({ label, ms, reads, scans, ...expected }));
}

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
function point(phase, id, x) {
  return Object.assign(new Event(phase), {
    pointerId: id,
    pointerType: "touch",
    clientX: x,
    clientY: 100,
  });
}
function target(rect) {
  return Object.assign(new EventTarget(), {
    contains: () => true,
    setPointerCapture() {},
    querySelector() {
      return { getBoundingClientRect: rect };
    },
  });
}

function pinch(calendar, fit, smaller, frames, limit) {
  const { dates: days } = studioWindow(
    { first: "2027-01-01", count: 31 },
    calendar,
  );
  const plot = 297,
    width = days.length * 34,
    columns = Math.floor(plot / 34);
  let scroll = 0,
    ended = 0,
    rulers = 0,
    calls = 0;
  const root = target(() => {
    rulers++;
    return { left: -scroll, width };
  });
  const spans = new Set();
  const view = {
    columns: days.length,
    pan() {
      throw Error("unexpected pan");
    },
    zoom(dir, ratio, mag, x) {
      assert.equal(x, 224);
      assert.equal(ratio, 641 / 714);
      const visible = (ratio * width - scroll) / plot;
      const off = Math.max(
        0,
        Math.min(
          days.length - columns,
          zoomColumn(days.length, ratio) - zoomColumn(columns, visible),
        ),
      );
      const first = days[off],
        count = diff(days[off + columns - 1], first) + 1;
      const w = studioWindow({ first, count }, calendar);
      const next =
        limit === undefined
          ? w.zoom(dir, visible, fit.count, fit, mag)
          : w.zoom(dir, visible, fit.count, fit, mag, limit);
      spans.add(next.first + "/" + next.count);
      calls++;
    },
  };
  startTouch(
    root,
    point("pointerdown", 1, 20),
    () => view,
    undefined,
    () => ended++,
  );
  window.dispatchEvent(point("pointermove", 1, 280));
  scroll = 417;
  window.dispatchEvent(point("pointerdown", 2, 168));
  for (let i = 0; i < frames; i++) {
    const x = 168 + (smaller ? 1 : -1) * (18 + (i % 4));
    window.dispatchEvent(point("pointermove", 2, x));
  }
  window.dispatchEvent(point("pointerup", 2, 168));
  assert.equal(ended, 1);
  assert.equal(rulers, 2);
  assert.deepEqual([...spans], [smaller ? "2027-01-18/12" : "2027-01-20/9"]);
  return { frames, calls, rulers, spans: [...spans] };
}

// Simulate a second gesture from a fixed starting window. In the first two
// cases the user moves only one working column away from the year bound.
function swipe(calendar, span, away) {
  const original = studioWindow(span, calendar);
  const initial = away ? studioWindow(original.pan(away), calendar) : original;
  const root = target(() => ({ left: 0, width: initial.dates.length * 34 }));
  let calls = 0,
    result;
  const spans = new Set();
  const view = {
    columns: initial.dates.length,
    zoom() {
      throw Error("unexpected zoom");
    },
    pan(delta) {
      result = initial.pan(delta);
      spans.add(JSON.stringify(result));
      calls++;
    },
  };
  const start = away > 0 ? 10 : 280;
  startTouch(root, point("pointerdown", 1, start), () => view);
  const end = (i) => start + (away > 0 ? 1 : -1) * i * 34;
  for (let i = 1; i <= 8; i++)
    window.dispatchEvent(point("pointermove", 1, end(i)));
  window.dispatchEvent(point("pointerup", 1, end(8)));
  if (away) assert.deepEqual(result, span);
  return { frames: 8, calls, unique: spans.size, result };
}
for (const [fit, n, frames] of [
  [full, 0, 24],
  [full, 3652, 24],
  [max, 0, 8],
  [max, 36525, 8],
]) {
  const cal = fixture(fit, n);
  // The axis memoizes the fit limit outside the gesture. Five arguments
  // on current sources still include the newer reachable-edge optimization.
  const limit = studioColumnCount(fit, cal);
  measure("pinch-in", cal, (c) => pinch(c, fit, false, frames, limit));
  measure("pinch-out-5args", cal, (c) => pinch(c, fit, true, frames));
  measure("pinch-out-axis-6args", cal, (c) =>
    pinch(c, fit, true, frames, limit),
  );
  measure("2099-end", cal, (c) =>
    swipe(c, { first: "2099-12-01", count: 31 }, -1),
  );
  measure("2000-start", cal, (c) =>
    swipe(c, { first: "2000-01-01", count: 31 }, 1),
  );
  measure("cross-year", cal, (c) =>
    swipe(c, { first: "2026-12-20", count: 35 }, 8),
  );
  measure("ordinary", cal, (c) =>
    swipe(c, { first: "2027-01-05", count: 31 }, 0),
  );
}
