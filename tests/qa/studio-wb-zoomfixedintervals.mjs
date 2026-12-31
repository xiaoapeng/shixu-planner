import assert from "node:assert/strict";
import { workdayCounter, workdayDelta } from "../../src/domain/plan.ts";
import { fixedStudioDays } from "../../src/domain/studioCalendar.ts";

// Independent UTC enumeration. The expected result uses neither the production
// date helpers nor their interval math, even across a leap day or century.
const begin = Date.UTC(2000, 0, 1);
const dates = Array.from(
  { length: (Date.UTC(2100, 0, 1) - begin) / 86400000 },
  (_, i) => new Date(begin + i * 86400000),
);
const names = dates.map((d) => d.toISOString().slice(0, 10));
const weekday = dates.map((d) => ![0, 6].includes(d.getUTCDay()));
let seed = 20280229,
  checked = 0;
function random(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed % n;
}
const calendar = {};
for (const mode of ["week", "explicit", "closed", "open", "mixed", "sparse"]) {
  for (const d of Object.keys(calendar)) delete calendar[d];
  for (let i = names.length - 1; i >= 0; i--) {
    const name = names[i];
    if (mode === "explicit") calendar[name] = weekday[i];
    if (mode === "open" || mode === "closed") calendar[name] = mode === "open";
    if (mode === "mixed" && random(17) < 5) calendar[name] = !weekday[i];
    if (
      mode === "sparse" &&
      ["02-29", "12-31", "01-01"].includes(name.slice(5))
    )
      calendar[name] = !weekday[i];
  }
  const prefix = [0];
  for (const [i, name] of names.entries())
    prefix.push(prefix[i] + Number(calendar[name] ?? weekday[i]));
  const count = workdayCounter(calendar);
  function check(i, j) {
    const a = names[i],
      b = names[j],
      expected = prefix[j + 1] - prefix[i];
    assert.equal(count(a, b), expected, mode + " " + a + " " + b);
    assert.equal(count(a, b), expected);
    const cents = [1, 23, 75, 100][checked % 4];
    const run = () => fixedStudioDays(a, b, cents / 100, calendar, count);
    if (!expected) assert.throws(run, /没有工作日/);
    else if (expected > 3600 || expected * cents > 300000)
      assert.throws(run, /超过/);
    else assert.equal(run(), (expected * cents) / 100);
    if (checked % 367 === 0) {
      const exclusive = prefix[j + 1] - prefix[i + 1];
      assert.equal(workdayDelta(a, b, calendar), exclusive);
      assert.equal(workdayDelta(b, a, calendar), exclusive ? -exclusive : 0);
    }
    checked++;
  }
  for (const i of [
    0,
    57,
    58,
    59,
    60,
    365,
    names.indexOf("2028-02-29"),
    names.length - 2,
    names.length - 1,
  ]) {
    for (const n of [
      0, 1, 2, 6, 7, 8, 28, 31, 59, 365, 366, 2999, 3000, 3599, 3600,
    ])
      check(i, Math.min(names.length - 1, i + n));
  }
  for (let k = 0; k < 1600; k++) {
    const i = random(names.length);
    check(i, Math.min(names.length - 1, i + random(k % 31 ? 91 : 5000)));
  }
  console.log({ mode, checked });
}
