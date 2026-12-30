import assert from "node:assert/strict";
import {
  studioWindow,
  studioPreset,
  rowInterval,
} from "../../src/ui/studio/studioWindow.ts";
import {
  phaseBands,
  scaleTicks,
  markerLabels,
  studioMarks,
  lowestBalance,
} from "../../src/ui/studio/scale.ts";
const add = (d, n) =>
  new Date(Date.parse(d) + 86400000 * n).toISOString().slice(0, 10);
let axes = 0,
  pan = 0,
  zoom = 0,
  intervals = 0,
  checks = 0;
const failures = [];
for (const first of ["2027-01-28", "2028-02-26", "2026-12-28"])
  for (let mask = 0; mask < 128; mask++) {
    const dates = Array.from({ length: 7 }, (_, i) => add(first, i)),
      last = dates.at(-1);
    const calendar = Object.fromEntries(
      dates.map((d, i) => [d, !!(mask & (1 << i))]),
    );
    const open = (d) =>
      calendar[d] ?? ![0, 6].includes(new Date(d).getUTCDay());
    const win = studioWindow({ first, count: dates.length }, calendar);
    const columns = mask ? dates.filter(open) : dates;
    assert.deepEqual(win.dates, columns);
    axes++;
    const fit = { first: add(first, -100), count: 220 };
    for (const step of [-3, -1, 1, 3]) {
      const next = studioWindow(win.pan(step), calendar);
      if (mask) {
        const reference = Array.from({ length: 45 }, (_, i) =>
          add(first, i - 19),
        ).filter(open);
        const at = reference.indexOf(columns[0]) + step;
        assert.deepEqual(next.dates, reference.slice(at, at + columns.length));
        pan++;
      }
    }
    for (const ratio of [0, 0.03, 0.31, 0.5, 0.723, 0.99, 1])
      for (const dir of [-1, 1]) {
        const next = studioWindow(
          win.zoom(dir, ratio, fit.count, fit),
          calendar,
        );
        const pick = (a) =>
          a[Math.min(a.length - 1, Math.floor(a.length * ratio))];
        if (pick(next.dates) !== pick(columns))
          failures.push({ mask, first, ratio, dir, columns, next: next.dates });
        zoom++;
      }
    const marks = dates.map((date, i) => ({
      id: "m" + i,
      date,
      name: "节点" + i,
      color: 1,
    }));
    const phases = marks.map((m) => ({ ...m, from: m.date, to: m.date }));
    for (const cell of [0.15, 2, 4.99, 8, 17, 29.95, 30, 34, 78.25]) {
      const ticks = scaleTicks(columns, cell, first, last);
      const bands = phaseBands(phases, columns, cell, first, last);
      for (const parts of [ticks, bands]) {
        assert.deepEqual(
          parts.flatMap((x) => columns.slice(x.offset, x.offset + x.count)),
          columns,
        );
        assert.ok(parts.every((p) => p.count > 0));
      }
      assert.deepEqual(
        bands.flatMap((b) => b.phases),
        phases,
      );
      const labels = markerLabels(
        studioMarks(marks, columns, first, last),
        columns,
        cell,
      );
      assert.deepEqual(
        labels.flatMap((l) => l.marks),
        marks,
      );
      for (const [i, label] of labels.entries())
        assert.ok(
          label.left >= 0 &&
            label.width > 0 &&
            label.left + label.width <= cell * columns.length + 0.0001 &&
            (!i ||
              labels[i - 1].left + labels[i - 1].width <= label.left + 0.0001),
        );
      const values = columns.map(
        (d) => [0.11, 0.12, -0.01, 0.25, -0.12, 0.3, 0.46][dates.indexOf(d)],
      );
      for (const tick of ticks) {
        const result = lowestBalance(tick, columns, values, calendar);
        const range = columns
          .slice(tick.offset, tick.offset + tick.count)
          .filter(open)
          .map((day) => ({ day, value: values[columns.indexOf(day)] }));
        range.sort((a, b) => a.value - b.value);
        assert.deepEqual(result, range[0]);
        checks++;
      }
      for (let i = -1; i < 8; i++)
        for (let j = i; j < 8; j++) {
          const start = add(first, i),
            end = add(first, j);
          const box = rowInterval(win, start, end, cell);
          intervals++;
          if (end < first || start > last) {
            assert.equal(box, null);
            continue;
          }
          const l = columns.filter((d) => d < start).length * cell,
            r = columns.filter((d) => d <= end).length * cell;
          assert.ok(
            box.x >= 0 &&
              box.right <= cell * columns.length + 1e-6 &&
              box.right > box.x,
          );
          assert.ok(
            box.x <= (l + r) / 2 + 1e-6 && box.right >= (l + r) / 2 - 1e-6,
          );
          assert.equal(box.start, columns.includes(start));
          assert.equal(box.end, columns.includes(end));
        }
    }
    for (const preset of ["日", "周", "月", "全局"]) {
      const s = studioPreset(preset, last, fit);
      assert.ok(s.first <= last && add(s.first, s.count - 1) >= last);
    }
  }
console.log({
  axes,
  pan,
  zoom,
  intervals,
  checks,
  failures: failures.length,
  masks: [...new Set(failures.map((f) => f.mask))],
  example: JSON.stringify(failures.slice(0, 1)),
});
assert.equal(failures.length, 0);
