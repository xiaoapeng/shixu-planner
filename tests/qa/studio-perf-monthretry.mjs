import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import {
  replay,
  replayWithSteps,
  rebaseActions,
} from "../../src/ui/studio/draft.ts";
import {
  remember,
  readDraft,
  restoredSubmission,
} from "../../src/ui/studio/storage.ts";
import {
  placementMonth,
  placementReplay,
  priorPlacement,
} from "../../src/ui/studio/assignment.ts";
import { analyze } from "../../src/domain/plan.ts";
const map = new Map();
Object.defineProperty(globalThis, "sessionStorage", {
  value: {
    setItem: (k, v) => map.set(k, v),
    getItem: (k) => map.get(k),
    removeItem: (k) => map.delete(k),
  },
});
const now = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};
function median(fn, n = 3) {
  const samples = [];
  for (let k = 0; k < n; k++) {
    let t = now();
    fn();
    samples.push(now() - t);
  }
  return +samples.sort((a, b) => a - b)[Math.floor(n / 2)].toFixed(3);
}
function count(fn) {
  const old = JSON.stringify;
  let serial = 0,
    chars = 0;
  try {
    JSON.stringify = (v, ...params) => {
      const s = old(v, ...params);
      if (v?.kind === "move") {
        serial++;
        chars += s.length;
      }
      return s;
    };
    fn();
    return { serial, chars };
  } finally {
    JSON.stringify = old;
  }
}
const tasks = +(process.argv[2] || 100),
  steps = +(process.argv[3] || 30),
  tries = (process.argv[4] || "1,5,20").split(",").map(Number);
const ids = Array.from({ length: tasks }, () => crypto.randomUUID());
const raw = sample();
raw.calendar = {};
const project = {
  id: "front",
  name: "前台",
  from: "2027-01-01",
  to: "2027-12-31",
  features: [],
  marks: [],
  phases: [],
  rootTasks: ids.map((id, i) => ({
    id,
    name: "执行" + i,
    owner: "p2",
    days: 0.01,
    rate: 0.01,
    start: "2027-01-28",
  })),
  studio: { order: ids, batches: [ids], fixed: [] },
};
raw.projects = [project];
const data = validate(raw),
  base = { data, pid: "front", revision: 3, day: "2026-12-30" };
const navigation = { month: "2027-01" };
let followed,
  month = navigation.month,
  prior = "2027-01-28";
const commands = Array.from({ length: steps }, (_, i) => {
  const start = i % 2 ? "2027-02-01" : "2027-01-29";
  const cmd = {
    kind: "move",
    ids,
    start,
    refit: false,
    intent: { scheduled: true, owner: "p2", starts: ids.map(() => prior) },
  };
  followed = {
    navigation,
    month,
    id: ids[0],
    previous: priorPlacement(followed, { start: prior, end: prior }),
    step: i + 1,
  };
  month = placementMonth(month, { start, end: start });
  prior = start;
  return cmd;
});
const originalPast = [];
const local = replay(base, commands, true, originalPast);
assert.equal(local.actions.length, steps);
assert.equal(local.project.rootTasks[0].start, prior);
assert.deepEqual(local.actions, commands);
const undo = originalPast.at(-1),
  hints = { navigation, placement: followed };
console.log(
  JSON.stringify({
    tasks,
    steps,
    past: originalPast.length,
    baseline: median(() => remember("base", base, undo.actions)),
    bytes: map.get("base").length,
  }),
);
let loaded;
for (const attemptN of tries) {
  const attempts = Array.from({ length: attemptN }, () => ({
    writeId: crypto.randomUUID(),
    actions: local.actions,
  }));
  const save = () =>
    remember("s", base, local.actions, attempts, undefined, hints);
  assert.ok(save());
  const len = map.get("s").length;
  const restore = () => (loaded = readDraft("s", base));
  const read = median(restore, 1);
  assert.equal(loaded.attempts.length, attemptN);
  assert.equal(loaded.actions.length, steps);
  assert.deepEqual(loaded.attempts[0].actions, loaded.actions);
  assert.equal(loaded.past.length, Math.min(steps, 30));
  const liveUndo = () =>
    remember("live", base, undo.actions, attempts, undefined, {
      navigation,
      placement: followed.previous,
    });
  assert.equal(loaded.placement.step, steps);
  assert.equal(loaded.placement.navigation, loaded.navigation);
  assert.equal(loaded.past.at(-1).placement.step, steps - 1);
  const undoHints = {
    navigation: loaded.navigation,
    placement: loaded.past.at(-1).placement,
  };
  const coldUndo = () =>
    remember(
      "cold",
      base,
      loaded.past.at(-1).actions,
      loaded.attempts,
      undefined,
      undoHints,
    );
  const cold = median(coldUndo),
    live = median(liveUndo);
  assert.equal(map.get("cold"), map.get("live"));
  const controlAttempts = loaded.attempts.map((a) => ({
    ...a,
    actions: loaded.actions,
  }));
  const controlUndo = () =>
    remember(
      "control",
      base,
      loaded.past.at(-1).actions,
      controlAttempts,
      undefined,
      undoHints,
    );
  const controlled = median(controlUndo);
  assert.equal(map.get("cold"), map.get("control"));
  const navHints = {
    navigation: { month: "2027-03" },
    placement: loaded.placement,
  };
  const nextMonth = (attempts) =>
    remember("month", base, loaded.actions, attempts, undefined, navHints);
  const navCold = median(() => nextMonth(loaded.attempts)),
    navCounts = count(() => nextMonth(loaded.attempts)),
    navData = map.get("month");
  const navLive = median(() => nextMonth(controlAttempts));
  assert.equal(navData, map.get("month"));
  console.log(
    JSON.stringify({
      attemptN,
      navCold,
      navLive,
      navCounts,
      hintExtra: len - navData.length,
    }),
  );
  const coldCounts = count(coldUndo);
  const liveCounts = count(liveUndo);
  console.log(
    JSON.stringify({
      attemptN,
      len,
      undoLen: map.get("live").length,
      read,
      live,
      cold,
      controlled,
      liveCounts,
      coldCounts,
      sameObject: loaded.attempts[0].actions[0] === loaded.actions[0],
    }),
  );
}
const newer = structuredClone(base);
newer.revision++;
newer.data.projects[0].name = "外端改名";
const filter = () => rebaseActions(base, loaded);
const remaining = filter();
const items = analyze(newer.data).items;
const rebuild = (withHints) => {
  const placements = placementReplay(
    withHints ? loaded.placement : undefined,
    newer.data.calendar,
    { project: newer.data.projects[0], items },
  );
  const past = [];
  const { draft } = replayWithSteps(
    newer,
    remaining,
    false,
    past,
    placements.observe,
  );
  assert.equal(draft.project.rootTasks[0].start, prior);
  assert.equal(past.length, Math.min(30, steps));
  if (withHints) assert.equal(placements.current.step, steps);
  return draft;
};
console.log(
  JSON.stringify({
    remaining: remaining.length,
    filter: median(filter),
    rebuild: median(() => rebuild(false), 1),
    withHints: median(() => rebuild(true), 1),
  }),
);
const before = { data, id: "group", revision: 3, me: { id: "user" } };
const latest = {
  ...before,
  revision: 4,
  confirmedWrite: loaded.attempts.at(-1).writeId,
  data: validate({ ...data, projects: [loaded.project] }, data),
  history: [{ action: "沉浸排期 · 前台" }],
};
let receipt;
const verify = median(
  () => (receipt = restoredSubmission(base, before, latest, loaded.attempts)),
  1,
);
assert.ok(receipt);
const confirmedPrefix = receipt.actions;
function firstUnmatched(snapshot) {
  return confirmedPrefix.findIndex(
    (cmd, i) =>
      snapshot.actions[i] !== cmd &&
      JSON.stringify(snapshot.actions[i]) !== JSON.stringify(cmd),
  );
}
const compare = () => firstUnmatched(loaded);
assert.equal(compare(), -1);
console.log(
  JSON.stringify({ verify, compare: median(compare), ...count(compare) }),
);
