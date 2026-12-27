import test from "node:test";
import assert from "node:assert/strict";
import * as plan from "../src/domain/plan.ts";
import {
  groupSchedule,
  previewCascade,
  dependencyWarnings,
} from "../src/domain/dependencies.ts";
import { trial, assertPublishedChange } from "../src/domain/scenarios.ts";
import { recommend } from "../src/domain/staffing.ts";
import { protectionError } from "../src/domain/protection.ts";
import { splitEffort } from "../src/domain/treeActions.ts";

const day = (n) => "2027-01-" + String(n).padStart(2, "0");
const task = (id, n = 4, days = 1) => ({
  id,
  name: id,
  owner: "dev",
  rate: 1,
  days,
  start: day(n),
});
const dual = (override = {}) => ({
  ...task("a", 4, 7),
  delivery: {
    repair: 2,
    testDays: 5,
    unit: "work",
    strategy: "parallel",
    ...override,
  },
});
const sample = (...tasks) => ({
  calendar: {},
  people: [{ id: "dev", name: "dev", rate: 1, windows: [] }],
  projects: [
    {
      id: "p",
      name: "p",
      from: day(1),
      to: day(29),
      features: [],
      rootTasks: tasks,
      phases: [],
      marks: [],
    },
  ],
});
const opts = { today: day(1), edit: true, root: "a", delay: 1, avoid: true };

test("parallel testing shares the second week with development, without duplicating the repair budget", () => {
  const a = dual();
  const b = { ...task("b", 11, 3), rate: 0.6 };
  const data = sample(a, b),
    model = plan.analyze(data);
  const i = model.items.get("a");
  assert.equal(i.release, day(8));
  assert.equal(i.end, day(15));
  assert.deepEqual(
    i.repairSlots.map((s) => s.load),
    Array(5).fill(0.4),
  );
  assert.equal(model.conflicts.length, 0);
  assert.equal(plan.projectEffort([...model.items.values()]).total.days, 10);
  assert.equal(plan.fitCapacity({ ...b, rate: 1 }, model, {}).end, day(15));
  assert.equal(plan.schedule({ ...a, start: "" }, {}).end, "");
});
test("zero reserve leaves waiting time, calendar weekends, profile gaps and tiny quotas intact", () => {
  const noRepair = plan.schedule(
    { ...dual({ repair: 0, testDays: 2, unit: "calendar" }), days: 5 },
    {},
  );
  assert.equal(noRepair.end, day(10));
  assert.equal(noRepair.slots.length, 5);
  const custom = plan.schedule(
    dual({ strategy: "custom", profile: [0, 1, 0, 0, 0.75, 0.25] }),
    {},
  );
  assert.equal(custom.end, day(18));
  assert.deepEqual(
    custom.timeline.slice(5).map((s) => s.load),
    [0, 1, 0, 0, 0.75, 0.25],
  );
  const after = plan.schedule(dual({ strategy: "after" }), {
    [day(11)]: false,
  });
  assert.equal(after.repairSlots[0].day, day(19));
  assert.equal(after.end, day(20));
  const tiny = plan.schedule({ ...dual({ repair: 0.02 }), days: 5.02 }, {});
  assert.equal(tiny.end, day(15));
  assert.equal(
    tiny.repairSlots.reduce((s, x) => s + x.load, 0),
    0.02,
  );
  const weekend = plan.schedule(dual({ unit: "calendar", testDays: 2 }), {});
  assert.equal(weekend.end, day(12));
  const boundary = plan.schedule({ ...dual(), start: "2099-12-24" }, {});
  assert.equal(boundary.end, "");
});
test("release dates feed FS and FF, resolve summaries and prefer actual dates without moving planned bookings", () => {
  const a = dual({ actual: day(7), releaseBaseline: day(8) });
  const b = {
    ...task("b", 8),
    predecessors: [{ id: "f", lag: 0, gate: "release" }],
  };
  const c = { ...task("c", 8), predecessors: [{ id: "f", lag: 0 }] };
  const data = sample(b, c);
  data.projects[0].features = [
    { id: "f", name: "F", tasks: [a, task("s", 5)] },
  ];
  const { rows, dates } = groupSchedule(data);
  assert.equal(dates.get("f").release, day(7));
  assert.equal(rows.get("b").minStart, day(8));
  assert.equal(rows.get("c").minStart, day(18));
  const item = plan.analyze(data).items.get("a");
  assert.equal(item.release, day(8));
  assert.equal(plan.releaseDates([item], {}).delta, -1);
  b.predecessors[0].type = "FF";
  assert.equal(groupSchedule(data).rows.get("b").minFinish, day(7));
  b.predecessors[0].type = "SS";
  assert.throws(() => groupSchedule(data), /准出/);
});
test("moving release cascades separately from final delivery and shifting the gate warns about new violations", () => {
  const a = dual();
  const b = {
    ...task("b", 11),
    owner: "",
    predecessors: [{ id: "a", lag: 0, gate: "release" }],
  };
  const data = sample(a, b);
  const preview = previewCascade(data, data.projects[0], opts);
  assert.equal(preview.rows.get("b").start, day(12));
  assert.equal(preview.rows.get("a").projected, day(18));
  const changed = structuredClone(data);
  delete changed.projects[0].rootTasks[1].predecessors[0].gate;
  assert.equal(dependencyWarnings(data, changed).length, 1);
});
test("automatic planning checks both phases and publishes an exact, dependency-safe curve", () => {
  const a = dual();
  const b = {
    ...task("b", 11, 3),
    predecessors: [{ id: "a", lag: 0, gate: "release" }],
  };
  const data = sample(a, b),
    m = plan.analyze(data);
  const fit = plan.fitCapacity(a, m, {});
  assert.ok(fit);
  const shifted = plan.schedule({ ...a, profile: fit.profile }, {});
  assert.equal(shifted.end, fit.end);
  assert.deepEqual(plan.overloads(a, m, shifted.slots), []);
  const result = trial(data, m, "dev", ["b", "a"], day(1));
  assert.equal(result.error, "");
  assert.equal(result.remaining, 0);
  assert.equal(result.model.items.get("b").slots[0].day, day(11));
  assert.equal(result.model.items.get("b").end, day(15));
  assert.doesNotThrow(() => assertPublishedChange(data, result.data, day(1)));
  const picks = recommend(data, m, data.projects[0], a, {
    today: day(1),
    from: day(4),
    target: day(15),
  }).candidates[0];
  assert.equal(picks.latest, null);
  assert.ok(picks.earliest);
  const offered = plan.schedule({ ...a, ...picks.earliest.patch }, {});
  assert.equal(offered.end, picks.earliest.end);
  assert.deepEqual(plan.overloads(a, m, offered.slots), []);
});
test("dual items preserve their stages under lock, split, and after release", () => {
  const a = dual({ actual: day(8) });
  const data = sample(a);
  assert.match(
    trial(data, plan.analyze(data), "dev", ["a"], day(1)).error,
    /准出/,
  );
  assert.equal(plan.fitCapacity(a, plan.analyze(data), {}), null);
  assert.throws(
    () => splitEffort(data.projects[0], "a", ["x", "y"], 1, {}),
    /双阶段/,
  );
  a.locked = true;
  const changed = structuredClone(data);
  changed.projects[0].rootTasks[0].delivery.testDays = 4;
  assert.match(protectionError(data, changed), /锁定/);
});

test("confirmed release protects the development promise while allowing repairs, calendar changes and an explicit withdrawal", () => {
  const a = dual({ actual: day(8) });
  a.profile = [0.5, 0.5];
  const data = sample(a);
  function error(patch) {
    const next = structuredClone(data);
    Object.assign(next.projects[0].rootTasks[0], patch);
    return protectionError(data, next);
  }
  for (const edit of [
    { start: day(5) },
    { rate: 0.7 },
    { days: 8 },
    { profile: [0] },
    { delivery: { ...a.delivery, repair: 1 } },
    { delivery: undefined },
    { start: day(5), delivery: { ...a.delivery, actual: undefined } },
  ])
    assert.match(error(edit), /准出/);
  assert.equal(
    error({ days: 8, delivery: { ...a.delivery, repair: 3 } }),
    undefined,
  );
  assert.equal(
    error({ delivery: { ...a.delivery, actual: undefined } }),
    undefined,
  );
  assert.equal(
    protectionError(data, { ...data, calendar: { [day(5)]: false } }),
    undefined,
  );
});
test("natural test ending on a weekend honors an FF gate and the remaining reserve is independently protected", () => {
  const a = { ...dual({ repair: 0, testDays: 2, unit: "calendar" }), days: 5 };
  a.predecessors = [{ id: "e", lag: 0, type: "FF" }];
  const e = { ...task("e", 10, 0), mode: "event" };
  const data = sample(a, e);
  const first = groupSchedule(data).rows.get("a");
  assert.equal(first.violation, 0);
  assert.equal(first.earliest, day(4));
  e.start = day(11);
  const preview = previewCascade(data, data.projects[0], {
    ...opts,
    root: "",
    delay: 0,
  });
  assert.equal(preview.rows.get("a").start, day(5));
  assert.equal(preview.rows.get("a").projected, day(13));
  const late = dual({ actual: day(20) });
  const d = sample(late);
  assert.equal(groupSchedule(d).rows.get("a").due, day(20));
  assert.equal(
    plan.deliveryDates([...plan.analyze(d).items.values()], {}).due,
    day(20),
  );
});

test("trailing zeros in custom repair do not extend the release-dependent FF span", () => {
  const a = {
    ...dual({
      strategy: "custom",
      repair: 0.5,
      profile: [0.5, 0, 0],
      testDays: 1,
    }),
    days: 1.5,
    predecessors: [{ id: "e", type: "FF", lag: 0 }],
  };
  const e = { ...task("e", 7, 0), mode: "event" };
  const data = sample(a, e);
  const planned = plan.schedule(a, {});
  assert.equal(planned.end, day(5));
  assert.equal(plan.duration(a), planned.timeline.length);
  assert.equal(groupSchedule(data).rows.get("a").earliest, day(6));
  const fit = plan.fitCapacity(
    a,
    plan.analyze(data),
    {},
    { first: "", protect: "", finish: day(7) },
  );
  assert.equal(fit.end, day(7));
  assert.equal(plan.schedule({ ...a, profile: fit.profile }, {}).end, fit.end);
});
