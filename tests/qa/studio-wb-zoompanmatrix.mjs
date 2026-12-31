import assert from "node:assert/strict";
import { studioWindow } from "../../src/ui/studio/studioWindow.ts";
import { add } from "../../src/domain/calendar.ts";
const stats = { checked: 0, incomplete: 0, different: 0 };
const failed = [];
for (const base of ["2000-01-01", "2027-01-01", "2028-02-01", "2099-10-01"]) {
  for (const offset of [
    0, 1, 2, 3, 4, 7, 10, 12, 14, 19, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31,
    40, 45, 49, 57, 60, 61, 62, 63, 64, 67, 68, 71, 85,
  ]) {
    for (const count of [3, 5, 7, 28, 29, 30, 31, 35, 61]) {
      if (base.startsWith("2099") && count + offset > 92) continue;
      const span = { first: add(base, offset), count },
        end = add(span.first, count - 1);
      for (const calendar of [
        {},
        { [span.first]: false, [end]: false },
        { [span.first]: false, [end]: true },
        { [span.first]: true, [end]: false },
      ]) {
        const before = studioWindow(span, calendar);
        if (before.closed) continue;
        // Generate an independent sequence of nearby workdays, including
        // sufficient margin for the largest cumulative shift of eight columns.
        const available = [];
        for (let k = -24; k < count + 24; k++) {
          const date = new Date(Date.parse(span.first) + k * 86400000);
          const day = date.toISOString().slice(0, 10);
          if (day < "2000-01-01" || day > "2099-12-31") continue;
          if (calendar[day] ?? ![0, 6].includes(date.getUTCDay()))
            available.push(day);
        }
        const columns = available.filter(
          (day) => day >= span.first && day <= end,
        );
        assert.deepEqual(before.dates, columns);
        const origin = available.indexOf(columns[0]);
        for (const path of [
          [1, -1],
          [-1, 1],
          [7, -7],
          [-7, 7],
          [1, 7, -1, -7],
          [-1, -7, 1, 7],
        ]) {
          let win = before,
            index = origin,
            ok = true;
          for (const delta of path) {
            const target = Math.max(
              0,
              Math.min(available.length - columns.length, index + delta),
            );
            const next = studioWindow(win.pan(delta), calendar);
            assert.deepEqual(
              next.dates,
              available.slice(target, target + columns.length),
              JSON.stringify({ span, calendar, path, delta, index, target }),
            );
            if (index + delta !== target) ok = false;
            index = target;
            win = next;
          }
          if (!ok) {
            stats.incomplete++;
            continue;
          }
          stats.checked++;
          if (win.dates.join() !== before.dates.join()) {
            if (stats.different++ < 2)
              console.log(
                "dates",
                JSON.stringify({
                  span,
                  calendar,
                  path,
                  after: [win.first, win.last],
                }),
              );
            continue;
          }
          if (before.first !== win.first || before.last !== win.last)
            failed.push({ span, calendar, path, after: [win.first, win.last] });
        }
      }
    }
  }
}
console.log(
  JSON.stringify({
    stats,
    failures: failed.length,
    examples: failed.slice(0, 15),
  }),
);
assert.equal(failed.length, 0);
assert.equal(stats.different, 0);
