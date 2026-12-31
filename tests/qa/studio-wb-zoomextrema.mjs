import assert from "node:assert/strict";
import { studioWindow } from "../../src/ui/studio/studioWindow.ts";
const dayMs = 86400000;
const day = (d, n) =>
  new Date(Date.parse(d) + n * dayMs).toISOString().slice(0, 10);
const stats = { fit: 0, same: 0, zoom: 0 };
for (const low of [true, false]) {
  const limit = low ? "2000-01-01" : "2099-12-31";
  const offset = low ? 1 : -1;
  const all = Array.from({ length: 182 }, (_, i) =>
    day(limit, offset * i),
  ).sort();
  const fit = { first: low ? limit : day(limit, -90), count: 91 };
  for (const calendar of [
    {},
    { [limit]: true },
    { [limit]: false },
    Object.fromEntries(
      Array.from({ length: 13 }, (_, i) => [day(limit, i * offset), false]),
    ),
    {
      [day(limit, 1 * offset)]: true,
      [day(limit, 3 * offset)]: false,
      [day(limit, 4 * offset)]: true,
    },
  ]) {
    const work = all.filter(
      (d) => calendar[d] ?? ![0, 6].includes(new Date(d).getUTCDay()),
    );
    const visible = (span) =>
      work.filter(
        (d) => d >= span.first && d <= day(span.first, span.count - 1),
      );
    const fitColumns = visible(fit).length;
    for (const pad of [0, 1, 2, 3, 5, 13, 18])
      for (const count of [1, 3, 5, 7, 10, 21, 31, 35]) {
        const original = {
          first: day(limit, low ? pad : -pad - count + 1),
          count,
        };
        const current = visible(original),
          n = current.length;
        if (!n) continue;
        const w = studioWindow(original, calendar);
        assert.deepEqual(w.dates, current);
        for (const ratio of [0, 0.1, 0.25, 0.5, 0.85, 1])
          for (const scale of [0.24, 0.52, 0.75, 0.96, 1]) {
            const k =
              scale === 1
                ? n
                : Math.min(fitColumns, Math.max(3, Math.round(n / scale)));
            const col = (n) => Math.min(n - 1, Math.floor(n * ratio + 1e-10));
            const i = work.indexOf(current[0]) + col(n) - col(k);
            const kind =
              k === n
                ? "same"
                : k === fitColumns || i < 0 || i + k > work.length
                  ? "fit"
                  : "zoom";
            const expected =
              kind === "same"
                ? original
                : kind === "fit"
                  ? fit
                  : {
                      first: work[i],
                      count:
                        (Date.parse(work[i + k - 1]) - Date.parse(work[i])) /
                          dayMs +
                        1,
                    };
            const actual = w.zoom(-1, ratio, fit.count, fit, scale, fitColumns);
            assert.deepEqual(
              actual,
              expected,
              JSON.stringify({
                limit,
                calendar,
                original,
                scale,
                ratio,
                n,
                k,
                actual,
                expected,
              }),
            );
            assert.deepEqual(w.zoom(-1, ratio, fit.count, fit, scale), actual);
            stats[kind]++;
          }
      }
  }
}
console.log(stats);
