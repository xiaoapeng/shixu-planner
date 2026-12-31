import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { schedule } from "../../src/domain/plan.ts";
import {
  captureIntent,
  run,
  rebaseActions,
  replayWithSteps,
  projectSignature,
  createStudioBoard,
} from "../../src/ui/studio/draft.ts";
import {
  suggestionMonth,
  placementReplay,
  priorPlacement,
} from "../../src/ui/studio/assignment.ts";
import { readDraft, remember } from "../../src/ui/studio/storage.ts";
const cache = new Map();
Object.defineProperty(globalThis, "sessionStorage", {
  value: cache,
  configurable: true,
});
cache.setItem = cache.set;
cache.getItem = cache.get;
cache.removeItem = cache.delete;
const failures = [];
let checked = 0,
  shortened = 0;
const leap = process.env.STUDIO_HINT_LEAP;
const year = leap ? 2028 : 2027;
const dates = [
  `${year}-01-28`,
  `${year}-02-01`,
  `${year}-02-25`,
  `${year}-03-01`,
];
const data = sample(),
  p = data.projects[0];
data.calendar = leap ? { "2028-01-29": true, "2028-03-04": true } : {};
data.projects = [p];
Object.assign(p, {
  from: `${year}-01-04`,
  to: `${year}-03-31`,
  features: [],
  marks: [],
  phases: [],
  rootTasks: [..."abcd"].map((id, i) => ({
    id,
    name: id,
    owner: i === 0 ? "p2" : "p0",
    start: i < 2 ? dates[0] : "",
    days: leap ? 1 : 4,
    ...(leap
      ? { profile: leap === "zero" ? [0, 0, 0, 1] : [0.15, 0, 0.65, 0.2] }
      : {}),
    rate: 1,
  })),
  studio: { order: [..."abcd"], batches: [["a"], ["b"]], fixed: [] },
});
if (leap === "zero") {
  for (const [start, first] of [
    [dates[0], dates[1]],
    [dates[2], dates[3]],
  ]) {
    const plan = schedule({ ...p.rootTasks[0], start }, data.calendar);
    assert.equal(plan.start, start);
    assert.equal(plan.slots[0].day, first);
    assert.equal(plan.end, first);
  }
}
const confirmed = process.env.STUDIO_HINT_BASE === "1";
if (confirmed) p.rootTasks[0].start = `${year}-03-01`;
const base = { data, pid: p.id, day: `${year - 1}-12-30`, revision: 2 };
const board = createStudioBoard(data, p, base.day);
const size = Number(process.env.STUDIO_HINT_MATRIX ?? 4);
for (let tag = 0; tag < 6 ** size; tag++) {
  let cursor = tag;
  const navigation = { month: `${year}-01` };
  const actions = [],
    past = [];
  let plan = data,
    placement;
  if (confirmed)
    placement = {
      navigation,
      id: "a",
      step: 0,
      month: navigation.month,
      span: { start: `${year}-03-01`, end: `${year}-03-04` },
    };
  const apply = (raw) => {
    const project = plan.projects[0];
    const cmd = captureIntent(raw, project.studio, project);
    past.push({ project, actions: actions.slice(), placement });
    plan = run(plan, p.id, base.day, cmd);
    actions.push(cmd);
  };
  apply({ kind: "priority", id: "c", target: "d" });
  for (let i = 0; i < size; i++) {
    const choice = cursor % 6;
    cursor = Math.floor(cursor / 6);
    const pos = choice % 2;
    const id = "ab"[pos];
    const current = plan.projects[0].rootTasks[pos];
    const start =
      dates[(dates.indexOf(current.start) + 1 + Math.floor(choice / 2)) % 4];
    const project = plan.projects[0],
      ctx = board(project);
    const month = suggestionMonth(
      navigation,
      placement,
      { project, actions },
      p,
      ctx,
    );
    const prior = placement && schedule(ctx.task(placement.id), data.calendar);
    apply({ kind: "move", ids: [id], start });
    placement = {
      id,
      step: actions.length,
      navigation,
      month,
      previous: priorPlacement(placement, prior),
    };
  }
  const project = plan.projects[0],
    draft = { project, actions, placement, past };
  const direct = suggestionMonth(
    navigation,
    placement,
    draft,
    p,
    board(project),
  );
  assert.ok(
    remember("s", base, actions, [], 0, { navigation, placement, past }),
  );
  const restored = readDraft("s", base);
  const reopened = suggestionMonth(
    restored.navigation,
    restored.placement,
    restored,
    p,
    board(restored.project),
  );
  const remaining = rebaseActions(base, draft);
  const moves = placementReplay(placement, data.calendar, { project: p });
  const { draft: rebuilt } = replayWithSteps(
    { ...base, revision: 3 },
    remaining,
    false,
    [],
    moves.observe,
  );
  const after = suggestionMonth(
    navigation,
    moves.current,
    rebuilt,
    p,
    board(rebuilt.project),
  );
  assert.equal(projectSignature(project), projectSignature(rebuilt.project));
  checked++;
  if (remaining.length < actions.length) shortened++;
  // Four working days from Jan 28 or Feb 25 overlap the next month.
  // Starts on Feb 1 and Mar 1 finish in the same calendar month.
  let expected = confirmed ? `${year}-03` : `${year}-01`;
  for (const cmd of actions) {
    if (cmd.kind !== "move") continue;
    const i = cmd.ids[0] === "a" ? 0 : 1;
    if (project.rootTasks[i].start === p.rootTasks[i].start) continue;
    const index = dates.indexOf(cmd.start);
    const startMonth = [`${year}-01`, `${year}-02`, `${year}-02`, `${year}-03`][
      index
    ];
    const endMonth = index < 2 ? `${year}-02` : `${year}-03`;
    if (expected < startMonth || expected > endMonth) expected = startMonth;
  }
  assert.equal(projectSignature(project), projectSignature(restored.project));
  if (direct !== reopened || direct !== after || direct !== expected)
    failures.push({ tag, direct, reopened, after, expected });
}
console.log({
  checked,
  shortened,
  failed: failures.length,
  first: failures.slice(0, 4),
});
assert.equal(failures.length, 0);
