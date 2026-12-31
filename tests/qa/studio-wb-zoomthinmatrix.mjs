import assert from "node:assert/strict";
import {
  studioWindow,
  rowInterval,
  intervalDay,
} from "../../src/ui/studio/studioWindow.ts";
const failures = [];
let cases = 0;
for (const count of [14, 31, 92, 366, 731, 4018, 36525]) {
  const start = count === 36525 ? "2000-01-01" : "2027-01-01";
  const date = (n) =>
    new Date(Date.parse(start) + 86400000 * n).toISOString().slice(0, 10);
  const dates = Array.from({ length: count }, (_, i) => date(i));
  for (const calendar of [
    null,
    {},
    Object.fromEntries(
      dates
        .slice(0, 11)
        .concat(dates.slice(-11))
        .map((d) => [d, false]),
    ),
  ]) {
    const win = studioWindow({ first: start, count }, calendar);
    for (const width of [98, 117.25, 147, 285, 481, 904, 1191.5]) {
      const cell = width / win.dates.length;
      if (cell >= 30) continue;
      for (const a of [
        -12,
        -3,
        0,
        1,
        2,
        5,
        10,
        13,
        Math.floor(count / 2),
        count - 18,
        count - 6,
        count - 2,
        count - 1,
      ]) {
        for (const n of [1, 2, 3, 5, 10, 15, 24, 72, 366, count]) {
          const b = a + n - 1;
          if (a >= count || b < 0 || (count === 36525 && (a < 0 || b >= count)))
            continue;
          const from = date(a),
            to = date(b);
          const bar = rowInterval(win, from, to, cell);
          assert.ok(bar);
          const first = a < 0 ? (win.dates[0] > to ? to : win.dates[0]) : from;
          const last =
            b >= count
              ? win.dates.at(-1) < from
                ? from
                : win.dates.at(-1)
              : to;
          const hits = Array.from({ length: 17 }, (_, i) =>
            intervalDay(
              win,
              from,
              to,
              cell,
              bar.x + ((bar.right - bar.x) * i) / 16,
            ),
          );
          cases++;
          if (
            hits[0] !== first ||
            hits.at(-1) !== last ||
            hits.some(
              (d, i) =>
                !d ||
                d < from ||
                d > to ||
                d < win.first ||
                d > win.last ||
                (i && d < hits[i - 1]),
            )
          ) {
            if (failures.length < 4)
              console.log({ count, width, from, to, first, last, hits });
            failures.push(cases);
          }
        }
      }
    }
  }
}
console.log({ cases, failed: failures.length });
assert.equal(failures.length, 0);
