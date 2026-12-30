import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { rebaseActions, replay } from "../../src/ui/studio/draft.ts";
const d = (n) => "2027-01-" + String(n).padStart(2, "0");
const failed = [];
for (const split of [false, true])
  for (const amount of [0, 0.35, 1]) {
    const data = sample(),
      p = data.projects[0],
      ids = ["a", "b"];
    data.calendar = {};
    Object.assign(p, {
      from: d(1),
      to: d(31),
      features: [],
      marks: [],
      phases: [],
      rootTasks: ids.map((id, i) => ({
        id,
        name: id,
        owner: "p2",
        days: 1,
        rate: 1,
        start: d(i ? 7 : 4),
      })),
      studio: { order: ids, batches: [ids], fixed: [] },
    });
    data.projects = [p];
    const base = { data, pid: p.id, day: "2026-12-30", revision: 2 };
    const actions = [
      { kind: "release", ids },
      { kind: "assign", ids, owner: "p2" },
      { kind: "move", ids, start: d(4) },
    ];
    if (split) actions.push({ kind: "split", id: "b", mode: "all" });
    const draft = replay(base, actions, true);
    const remote = structuredClone(base);
    remote.revision++;
    if (amount)
      remote.data.projects.push({
        ...p,
        id: "q",
        name: "其他",
        studio: undefined,
        rootTasks: [
          { ...p.rootTasks[0], id: "ext", rate: amount, days: amount },
        ],
      });
    const compact = rebaseActions(base, draft);
    const [a, b] = draft.project.rootTasks;
    assert.deepEqual([a.start, b.start], [d(4), d(5)]);
    let result;
    try {
      result = replay(remote, compact).project.rootTasks;
    } catch (e) {
      console.log({ split, amount, reason: e.message });
      assert.ok(amount);
      continue;
    }
    console.log({
      split,
      amount,
      result: result.map((t) => [t.start, t.profile]),
    });
    if (result[0].start !== a.start || result[0].profile?.length)
      failed.push({ split, amount });
  }
assert.deepEqual(failed, []);
