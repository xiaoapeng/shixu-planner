import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { analyze } from "../../src/domain/plan.ts";
import { validate } from "../../src/server/validate.ts";
import {
  placementMonth,
  placementReplay,
  priorPlacement,
} from "../../src/ui/studio/assignment.ts";
import {
  rebaseActions,
  replay,
  replayWithSteps,
} from "../../src/ui/studio/draft.ts";
import { restoredSubmission } from "../../src/ui/studio/storage.ts";

function median(fn) {
  fn();
  const times = [];
  for (let i = 0; i < 3; i++) {
    const t = process.threadCpuUsage();
    fn();
    const { user, system } = process.threadCpuUsage(t);
    times.push((user + system) / 1000);
  }
  return +times.sort((a, b) => a - b)[1].toFixed(2);
}

const navigation = { month: "2027-01" };
const move = (id, start) => ({ kind: "move", ids: [id], start });
function fixture(count, days) {
  const data = sample();
  data.calendar = {};
  const ids = Array.from({ length: count }, (_, i) => "t" + i);
  data.people = ids.map((id) => ({
    ...data.people[0],
    id: "p" + id,
    name: "成员" + id,
  }));
  data.projects = [
    {
      id: "front",
      name: "前台",
      from: "2027-01-01",
      to: "2036-12-31",
      phases: [],
      marks: [],
      features: [],
      rootTasks: ids.map((id, i) => ({
        id,
        name: "执行" + i,
        start: days ? "2027-02-01" : i ? "" : "2027-01-29",
        days: days || 1,
        rate: 1,
        owner: "p" + id,
      })),
      studio: { order: ids, batches: ids.map((id) => [id]), fixed: [] },
    },
  ];
  return validate(data);
}

// A late receipt acknowledges a prefix, leaving exactly one unsaved move.
// Measure receipt verification and the two phases of rebase independently.
function prefix(confirmed) {
  const data = fixture(200);
  const base = { data, pid: "front", day: "2026-12-30", revision: 3 };
  const before = { data, me: { id: "user" }, id: "group", revision: 3 };
  const commands = Array.from({ length: confirmed }, (_, i) =>
    move("t0", i % 2 ? "2027-03-01" : "2027-02-01"),
  );
  const draft = replay(base, [...commands, move("t0", "2027-04-01")], true);
  const actions = draft.actions.slice(0, confirmed);
  const submitted = replay(base, actions, true);
  const latest = {
    ...before,
    revision: 4,
    confirmedWrite: "receipt",
    data: validate({ ...data, projects: [submitted.project] }, data),
    history: [{ action: "沉浸排期 · 前台" }],
  };
  const attempts = [{ writeId: latest.confirmedWrite, actions }];
  const receipt = () => restoredSubmission(base, before, latest, attempts);
  const accepted = receipt();
  assert.deepEqual(accepted.actions, actions);
  const select = () => rebaseActions(base, draft, accepted.actions.length);
  const tail = select();
  assert.equal(tail.length, 1);
  assert.equal(tail[0].draftStep, confirmed + 1);
  const current = { ...base, data: latest.data, revision: latest.revision };
  const apply = () => replayWithSteps(current, tail, false, []);
  assert.deepEqual(apply().draft.project, draft.project);
  const timing = {
    confirmed,
    receiptMs: median(receipt),
    selectMs: median(select),
    tailMs: median(apply),
  };
  // The last row is never moved. Count its reads after timing.
  const last = data.projects[0].rootTasks.at(-1);
  const name = last.name;
  let reads = 0;
  Object.defineProperty(last, "name", {
    enumerable: true,
    get() {
      reads++;
      return name;
    },
  });
  receipt();
  const receiptReads = reads;
  reads = 0;
  select();
  return { ...timing, receiptReads, selectReads: reads };
}

// A later refresh has no new receipt. The confirmed moves still determine
// the suggested month, but none of them should become undoable again.
function months(days) {
  const data = fixture(40, days);
  const project = data.projects[0];
  const { items } = analyze(data);
  const confirmed = project.rootTasks.map((task) => move(task.id, task.start));
  let latest;
  let month = navigation.month;
  for (const [i, task] of project.rootTasks.entries()) {
    latest = {
      navigation,
      month,
      id: task.id,
      step: i + 1,
      previous: priorPlacement(latest, items.get(latest?.id)),
    };
    month = placementMonth(month, items.get(task.id));
  }
  const restore = () =>
    placementReplay(latest, data.calendar, { project, confirmed }).current;
  const saved = restore();
  const repeat = (calendar = data.calendar) =>
    placementReplay(saved, calendar, { project }).current;
  assert.deepEqual(repeat(), saved);
  assert.equal(month, "2027-02");
  let count = 0;
  for (let p = saved; p; p = p.previous) {
    const item = items.get(p.id);
    assert.equal(p.step, 0);
    assert.deepEqual(p.span, { start: item.start, end: item.end });
    count++;
  }
  assert.equal(count, confirmed.length);
  const restoreMs = median(restore);
  const repeatMs = median(repeat);
  let calendarReads = 0;
  repeat(
    new Proxy(data.calendar, {
      get(calendar, day) {
        calendarReads++;
        return calendar[day];
      },
    }),
  );
  // PlanningStudio supplies the latest model. Verify that both the receipt
  // and a later rebase agree with the uncached domain calculation.
  let cachedReads = 0;
  const observed = new Proxy(data.calendar, {
    get(calendar, day) {
      cachedReads++;
      return calendar[day];
    },
  });
  const cachedRestore = () =>
    placementReplay(latest, observed, { project, items, confirmed }).current;
  const cachedRepeat = () =>
    placementReplay(saved, observed, { project, items }).current;
  assert.deepEqual(cachedRestore(), saved);
  assert.deepEqual(cachedRepeat(), saved);
  const cachedRestoreMs = median(cachedRestore);
  const cachedRepeatMs = median(cachedRepeat);
  assert.equal(cachedReads, 0);
  return {
    days,
    count,
    restoreMs,
    repeatMs,
    calendarReads,
    cachedRestoreMs,
    cachedRepeatMs,
    cachedReads,
  };
}

console.table([1, 31, 101].map(prefix));
console.table([1, 100, 1000].map(months));
