import assert from "node:assert/strict";
import {
  studioWindow,
  studioColumnCount,
} from "../../src/ui/studio/studioWindow.ts";
const date = (n) => new Date(Date.UTC(2027, 0, n)).toISOString().slice(0, 10);
let checked = 0,
  stalled = 0,
  shrunk = 0,
  overshoot = 0;
const samples = {};
for (const calendar of [
  {},
  Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [date(11 + i), false]),
  ),
  { [date(2)]: true, [date(3)]: true, [date(7)]: false, [date(9)]: true },
]) {
  for (let start = 1; start <= 12; start++)
    for (let count = 3; count <= 22; count++) {
      const original = { first: date(start), count };
      const win = studioWindow(original, calendar);
      const n = win.dates.length;
      if (win.closed || n < 3) continue;
      for (const first of [date(1), date(4), date(11), date(28)])
        for (let span = 3; span <= 24; span++) {
          const fit = { first, count: span };
          const limit = studioColumnCount(fit, calendar);
          assert.equal(limit, studioWindow(fit, calendar).dates.length);
          if (n >= limit) continue;
          for (const ratio of [0, 0.5, 0.95]) {
            checked++;
            const next = win.zoom(-1, ratio, span, fit);
            const after = studioWindow(next, calendar).dates.length;
            const log = {
              original,
              n,
              fit,
              limit,
              ratio,
              next,
              after,
              calendar,
            };
            if (after < n) {
              shrunk++;
              samples.shrunk ??= log;
            }
            if (after === n) {
              stalled++;
              samples.stalled ??= log;
            }
            if (after > limit) {
              overshoot++;
              samples.overshoot ??= log;
            }
          }
        }
    }
}
console.log(JSON.stringify({ checked, shrunk, stalled, overshoot, samples }));
assert.equal(shrunk, 0);
assert.equal(stalled, 0);
assert.equal(overshoot, 0);
