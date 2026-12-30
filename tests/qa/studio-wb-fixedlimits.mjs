import assert from "node:assert/strict";
import { fixedStudioDays } from "../../src/domain/studioCalendar.ts";
import { schedule } from "../../src/domain/plan.ts";
const date = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const num = (d) => Date.parse(d + "T00:00:00Z") / 86400000;
let checked = 0;
for (const first of ["2000-01-01", "2027-12-16", "2028-02-16", "2099-12-01"]) {
  const days = Array.from({ length: 31 }, (_, i) => date(num(first) + i));
  for (const mode of ["usual", "swap", "rest", "all"]) {
    const calendar = Object.fromEntries(
      days.flatMap((day, i) =>
        mode === "usual" || (mode === "swap" && i % 3 !== 0)
          ? []
          : [[day, mode === "all" || (mode === "swap" && i % 2 === 0)]],
      ),
    );
    for (const [i, from] of days.entries())
      for (const to of days.slice(i))
        for (const rate of [0.01, 0.29, 0.99, 1]) {
          const count = days.filter(
            (d) =>
              d >= from &&
              d <= to &&
              (calendar[d] ??
                ![0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay())),
          ).length;
          const calc = () => fixedStudioDays(from, to, rate, calendar);
          if (count === 0) assert.throws(calc, /没有工作日/);
          else assert.equal(calc(), (count * Math.round(rate * 100)) / 100);
          checked++;
        }
  }
}
const start = "2027-01-04";
const weekdays = [];
for (let n = num(start); weekdays.length < 3601; n++)
  if (![0, 6].includes(new Date(n * 86400000).getUTCDay()))
    weekdays.push(date(n));
for (const n of [2999, 3000, 3001, 3599, 3600, 3601])
  for (const rate of [0.01, 0.83, 0.84, 1]) {
    const calc = () => fixedStudioDays(start, weekdays[n - 1], rate, {});
    if (n > 3600 || n * Math.round(rate * 100) > 300000)
      assert.throws(calc, /超过/);
    else {
      const task = {
        id: "a",
        name: "值守",
        owner: "p2",
        start,
        days: calc(),
        rate,
      };
      const plan = schedule(task, {});
      assert.equal(plan.end, weekdays[n - 1]);
      assert.equal(plan.slots.length, n);
      assert.ok(plan.slots.every((s) => s.load === rate));
    }
    checked++;
  }
console.log(checked, "组固定区间日历及工期、人日上限通过");
