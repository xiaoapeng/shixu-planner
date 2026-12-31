import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  replay,
  rebaseActions,
  projectSignature,
  replayWithSteps,
} from "../../src/ui/studio/draft.ts";
import { remember, readDraft } from "../../src/ui/studio/storage.ts";
const memory = new Map();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, v) => memory.set(key, v),
    removeItem: (key) => memory.delete(key),
  },
});
for (const count of [496, 497, 498]) {
  const data = sample(),
    p = data.projects[0],
    order = [..."abcd"];
  data.calendar = {};
  data.projects = [p];
  Object.assign(p, {
    from: "2027-01-01",
    to: "2027-03-31",
    features: [],
    marks: [],
    phases: [],
    studio: { order, batches: [], fixed: [] },
    rootTasks: order.map((id) => ({
      id,
      name: id,
      days: 1,
      owner: "",
      start: "",
      rate: 1,
      profile: [0.15, 0.65, 0.2],
    })),
  });
  const base = { data, pid: p.id, day: "2027-01-01", revision: 2 };
  const actions = Array.from({ length: count }, (_, i) => ({
    kind: "assign",
    ids: ["a", "b"],
    owner: i % 2 ? "p0" : "p2",
  }));
  actions.unshift({ kind: "effort", id: "a", days: 0.15 });
  actions.push(
    { kind: "effort", id: "a", days: 0.8 },
    { kind: "priority", id: "c", target: "d" },
  );
  const local = replay(base, actions, true);
  assert.equal(local.actions.length, count + 3);
  const fits = count + 3 <= 500;
  assert.equal(remember("trial", base, local.actions), fits);
  const saved = readDraft("trial", base);
  console.log({ count, fits, recovered: saved.actions.length });
  if (!fits) {
    assert.equal(saved.actions.length, 0);
    continue;
  }
  assert.equal(saved.actions.length, count + 3);
  assert.equal(saved.past.length, 30);
  assert.equal(
    projectSignature(saved.project),
    projectSignature(local.project),
  );
  for (const skip of [
    0,
    1,
    2,
    3,
    count - 29,
    count - 1,
    count,
    count + 1,
    count + 2,
  ]) {
    const pending = rebaseActions(base, saved, skip);
    const peer = structuredClone(base);
    peer.revision++;
    const q = peer.data.projects[0];
    q.rootTasks = structuredClone(local.project.rootTasks);
    q.studio.batches = [["a", "b"]];
    const past = [];
    const { draft, steps } = replayWithSteps(peer, pending, false, past);
    assert.equal(
      projectSignature(draft.project),
      projectSignature(local.project),
    );
    assert.deepEqual(steps, [count + 3], String(skip));
    assert.equal(past.length, 1);
    assert.deepEqual(past[0].project, q);

    // A confirmed prefix can already contain the final owner. Otherwise
    // retain the local transfers but never undo the peer's final estimate.
    const accepted = skip
      ? replay(base, saved.actions.slice(0, skip), true).project
      : p;
    const other = structuredClone(accepted);
    peer.data.projects[0] = other;
    const a = other.rootTasks[0],
      target = local.project.rootTasks[0];
    a.days = target.days;
    a.profile = structuredClone(target.profile);
    const pendingPast = [];
    const partial = replayWithSteps(peer, pending, false, pendingPast);
    assert.equal(
      projectSignature(partial.draft.project),
      projectSignature(local.project),
    );
    assert.equal(partial.steps.at(-1), count + 3);
    const transfers =
      a.owner === target.owner ? 0 : count - Math.max(0, skip - 1);
    assert.equal(partial.steps.length, transfers + 1);
    assert.equal(pendingPast.length, Math.min(30, transfers + 1));
    for (const d of pendingPast) {
      assert.equal(d.project.rootTasks[0].days, 0.8);
      assert.deepEqual(d.project.rootTasks[0].profile, [0.15]);
    }
  }
}
