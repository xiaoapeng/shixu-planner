import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { add, analyze, bounds, diff, work } from "../../src/domain/plan.ts";
import { studioRemaining } from "../../src/domain/studioCapacity.ts";
import { validate } from "../../src/server/validate.ts";
import { studioWindow } from "../../src/ui/studio/studioWindow.ts";
import { lowestBalance, scaleTicks } from "../../src/ui/studio/scale.ts";

// Measure date projection and the balance strip separately from React and SVG.
const start = "2027-01-04";
function fixture(years, periods) {
  const data = sample();
  data.calendar = { "2027-01-06": false, "2027-01-09": true };
  const person = data.people.find((p) => p.id === "p0");
  // These historical periods cannot change the selected ten-year balance.
  person.windows = Array.from({ length: periods }, (_, i) => {
    const date = add("2025-01-01", i);
    return { from: date, to: date, rate: 0.5 };
  });
  const project = {
    id: "front",
    name: "前台",
    from: start,
    to: years === 1 ? "2027-12-31" : "2036-12-31",
    marks: [],
    phases: [],
    features: [],
  };
  function task(id, date, days) {
    return { id, name: id, owner: person.id, start: date, days, rate: days };
  }
  data.projects = [
    {
      ...project,
      rootTasks: Array.from({ length: 400 }, (_, i) =>
        task("t" + i, add(start, 7 * Math.floor(i / 100)), 0.01),
      ),
      marks:
        years === 100
          ? ["2000-01-01", "2099-12-31"].map((date, i) => ({
              id: "m" + i,
              name: "周期外里程碑" + i,
              color: 0,
              date,
            }))
          : [],
    },
    {
      ...project,
      id: "external",
      name: "其他项目",
      rootTasks: [task("extra", start, 0.1)],
    },
  ];
  const saved = validate(data);
  const model = analyze(saved);
  const { start: first, end } = bounds(saved.projects[0], model);
  const fit = { first, count: diff(end, first) + 1 };
  return { model, fit, calendar: saved.calendar };
}

function median(fn) {
  fn();
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const begin = process.threadCpuUsage();
    fn();
    const { user, system } = process.threadCpuUsage(begin);
    samples.push((user + system) / 1000);
  }
  return +samples.sort((a, b) => a - b)[1].toFixed(2);
}

function balances(days, model, calendar) {
  return days.map((day) => studioRemaining(model, "p0", day, calendar));
}

// A drag of a dependency handle changes the pointer position but leaves
// the projected dates, ticks and available units unchanged.
function redraw(days, ticks, available, calendar) {
  return {
    restVisible: !!calendar && days.some((d) => !work(d, calendar)),
    lows: ticks.map((tick) => lowestBalance(tick, days, available, calendar)),
  };
}

const cases = [];
for (const [years, periods] of [
  [1, 0],
  [10, 0],
  [10, 300],
  [100, 0],
]) {
  const { model, fit, calendar } = fixture(years, periods);
  const win = studioWindow(fit, calendar);
  const { dates: days, first, last } = win;
  const ticks = scaleTicks(days, 920 / days.length, first, last);
  const available = balances(days, model, calendar);
  const render = () => redraw(days, ticks, available, calendar);
  // Only a nonempty working-day projection can skip the second calendar
  // check. A natural-day or fully closed view still needs that check.
  assert.ok(!win.closed && !fit.natural);
  const projected = () => redraw(days, ticks, available);
  assert.deepEqual(render(), projected());
  assert.ok(render().lows.some((v) => v.day === start && v.value === -0.1));
  const zoom = (sizes) => {
    let current = win;
    for (const dir of [1, 1, -1, -1]) {
      const span = current.zoom(dir, 0.5, fit.count, fit);
      current = studioWindow(span, calendar);
      const { dates, first, last } = current;
      sizes?.push(dates.length);
      redraw(
        dates,
        scaleTicks(dates, 920 / dates.length, first, last),
        balances(dates, model, calendar),
        calendar,
      );
    }
    return current;
  };
  const sizes = [days.length];
  assert.deepEqual(zoom(sizes).dates, days);
  assert.ok(sizes[0] > sizes[1] && sizes[1] > sizes[2]);
  assert.ok(sizes[2] < sizes[3] && sizes[3] < sizes[4]);
  const metrics = {
    years,
    periods,
    columns: days.length,
    balanceMs: median(() => balances(days, model, calendar)),
    redrawMs: median(render),
    projectedMs: median(projected),
    fourZoomsMs: median(zoom),
  };
  cases.push({ metrics, model, calendar, days, ticks, available });
}

// Count property reads after all CPU samples to avoid JIT interference.
assert.deepEqual(cases[1].available, cases[2].available);
const results = cases.map((input) => {
  const { metrics, model, calendar, days, ticks, available } = input;
  let calendarReads = 0;
  let periodReads = 0;
  const counted = new Proxy(calendar, {
    get(target, key) {
      calendarReads++;
      return target[key];
    },
  });
  redraw(days, ticks, available, counted);
  const person = model.people.get("p0");
  const people = new Map(model.people);
  people.set("p0", {
    ...person,
    windows: person.windows.map((period) => ({
      ...period,
      get from() {
        periodReads++;
        return period.from;
      },
    })),
  });
  assert.deepEqual(balances(days, { ...model, people }, calendar), available);
  return { ...metrics, calendarReads, periodReads };
});
console.table(results);
