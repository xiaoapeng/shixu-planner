// Node --experimental-strip-types tests/qa/studio-perf-fixedoverlap.mjs
// No DOM, database or write operations. Time and property reads in separate passes.
import assert from "node:assert/strict";
import { add } from "../../src/domain/calendar.ts";
import { workdayCounter, workdayDelta } from "../../src/domain/plan.ts";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { run } from "../../src/ui/studio/draft.ts";

const dates = Array.from({ length: 3652 }, (_, i) => add("2027-01-01", i));
const weekday = (d) => ![0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay());
const weekdays = dates.filter((d) => d >= "2027-01-04" && weekday(d));
const explicit = Object.fromEntries(dates.map((d) => [d, weekday(d)]));
function pairs(start, step, n) {
  // Swap Fridays and Saturdays within the common span, preserving total hours.
  const result = {};
  for (let i = 0; i < n; i++) {
    const date = add(start, i * step);
    assert.equal(new Date(date + "T00:00:00Z").getUTCDay(), 5);
    result[date] = false;
    result[add(date, 1)] = true;
  }
  return result;
}
const sparse = pairs("2027-06-04", 21, 60);
const spread = pairs("2027-02-05", 56, 60);
const outside = pairs("2035-01-05", 7, 60);
const counted = (cal, fn) => {
  let reads = 0,
    scans = 0;
  fn(
    new Proxy(cal, {
      ownKeys(o) {
        scans++;
        return Reflect.ownKeys(o);
      },
      get(o, k) {
        if (typeof k === "string" && k.length === 10) reads++;
        return o[k];
      },
    }),
  );
  return { scans, reads };
};
const clock = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};
function time(fn) {
  const t = Array.from({ length: 3 }, () => {
    const start = clock();
    fn();
    return clock() - start;
  });
  return +t.sort((a, b) => a - b)[1].toFixed(3);
}
// Reference candidate for the interval-count pass only. Build the cumulative
// adjustment once, and apply it to the normal-week count with two binary searches.
function reference(calendar) {
  const entries = Object.keys(calendar).sort(),
    sums = [0];
  for (const d of entries)
    sums.push(sums.at(-1) + Number(calendar[d]) - Number(weekday(d)));
  function end(d, inclusive) {
    let lo = 0,
      hi = entries.length;
    while (lo < hi) {
      const i = (lo + hi) >>> 1;
      if (entries[i] < d || (inclusive && entries[i] === d)) lo = i + 1;
      else hi = i;
    }
    return sums[lo];
  }
  return (a, b) =>
    workdayDelta(a, b, {}) + Number(weekday(a)) + end(b, true) - end(a, false);
}
function test(label, calendar, len, same = false) {
  const intervals = Array.from({ length: 100 }, (_, i) => {
    const k = same ? 0 : i;
    return {
      id: "t" + i,
      from: weekdays[k],
      to: weekdays[k + len - 1],
      rate: 0.01,
    };
  });
  const positions = new Map(dates.map((d, i) => [d, i]));
  const totals = [0];
  for (const d of dates)
    totals.push(totals.at(-1) + Number(calendar[d] ?? weekday(d)));
  const truth = intervals.map(
    ({ from, to }) =>
      totals[positions.get(to) + 1] - totals[positions.get(from)],
  );
  if (label.startsWith("spread"))
    assert.ok(truth.every((n) => Math.abs(n - len) <= 1));
  else assert.deepEqual(truth, Array(100).fill(len));
  const batch = (factory, cal = calendar) => {
    const workdays = factory(cal);
    return intervals.map((x) => workdays(x.from, x.to));
  };
  assert.deepEqual(batch(workdayCounter), truth);
  assert.deepEqual(batch(reference), truth);
  const raw = sample(),
    p = raw.projects[0];
  raw.projects = [p];
  raw.calendar = calendar;
  Object.assign(p, {
    from: dates[0],
    to: dates.at(-1),
    features: [],
    marks: [],
    phases: [],
    rootTasks: [
      { id: "a", name: "新项", owner: "", start: "", days: 1, rate: 1 },
      ...intervals.map((f, i) => ({
        id: f.id,
        name: f.id,
        owner: "p1",
        rate: f.rate,
        start: f.from,
        days: truth[i] / 100,
      })),
    ],
    studio: {
      order: ["a", ...intervals.map((x) => x.id)],
      fixed: intervals,
      batches: [],
    },
  });
  const data = validate(raw);
  const fix = (cal = data.calendar, valid = true) => {
    const input = {
      kind: "fix",
      id: "a",
      owner: "p2",
      from: "2027-01-04",
      to: valid ? "2027-01-29" : "",
      rate: 0.24,
    };
    const go = () => run({ ...data, calendar: cal }, p.id, "2026-12-30", input);
    if (!valid) {
      assert.throws(go, /固定投入的起止日期/);
      return;
    }
    const result = go().projects[0];
    assert.equal(result.studio.fixed.length, 101);
    assert.equal(result.rootTasks[0].days, 4.8);
  };
  fix();
  fix(data.calendar, false);
  const counterReads = counted(calendar, (c) => batch(workdayCounter, c)).reads;
  const live = counted(data.calendar, fix);
  console.log(
    JSON.stringify({
      label,
      len,
      entries: Object.keys(calendar).length,
      counterReads,
      counterMs: time(() => batch(workdayCounter)),
      referenceMs: time(() => batch(reference)),
      fixMs: time(() => fix()),
      emptyEndMs: time(() => fix(data.calendar, false)),
      ...live,
    }),
  );
}
for (const [name, cal, len, same] of [
  ["empty", {}, 1000],
  ["sparse-outside", outside, 1000],
  ["sparse-inside", sparse, 1000],
  ["same", explicit, 1000, true],
  ["distinct", explicit, 250],
  ["distinct", explicit, 1000],
  ["spread", spread, 1000],
  ["spread-explicit", { ...explicit, ...spread }, 1000],
  ["same-calendar-as-sparse", { ...explicit, ...sparse }, 1000],
])
  test(name, cal, len, same);
