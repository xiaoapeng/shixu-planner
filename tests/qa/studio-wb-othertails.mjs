import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { rebaseActions, replay } from "../../src/ui/studio/draft.ts";
const d = (i) => "2027-01-" + String(i).padStart(2, "0");
const assign = (owner) => ({ kind: "assign", ids: ["a"], owner });
const release = { kind: "release", ids: ["a"] };
const move = (i, id = "a", refit = false) => ({
  kind: "move",
  ids: [id],
  start: d(i),
  refit,
});
const fix = {
  kind: "fix",
  id: "a",
  owner: "p2",
  rate: 1,
  from: d(12),
  to: d(12),
};
const groups = {
  plain: [move(12)],
  owner: [assign("p3"), move(12), assign("p2")],
  replace: [release, assign("p2"), move(12)],
  unfix: [fix, release, assign("p2"), move(12)],
  fixed: [assign("p3"), fix],
  link: [
    { kind: "link", id: "b", target: "a" },
    move(12),
    { kind: "unlink", id: "b", target: "a" },
  ],
};
let trials = 0,
  blocked = 0;
const failures = [];
for (const [kind, actions] of Object.entries(groups)) {
  const data = sample(),
    p = data.projects[0],
    order = [..."abc"];
  data.calendar = {};
  data.projects = [p];
  Object.assign(p, {
    from: d(1),
    to: d(31),
    phases: [],
    marks: [],
    features: [],
    rootTasks: order.map((id, i) => ({
      id,
      name: id,
      owner: ["p2", "p1", "p0"][i],
      days: 1,
      rate: 1,
      start: d([11, 6, 4][i]),
    })),
    studio: { order, batches: [["a"], ["c"]], fixed: [] },
  });
  data.projects.push({
    ...p,
    id: "q",
    name: "外部",
    studio: undefined,
    rootTasks: [{ ...p.rootTasks[2], id: "ext", owner: "", start: "" }],
  });
  const base = { data, pid: p.id, day: "2026-12-30", revision: 2 };
  const control = replay(base, actions, true);
  for (const rate of [0.25, 0.75, 1])
    for (let first = 0; first <= actions.length; first++)
      for (let second = first; second <= actions.length; second++) {
        const raw = actions.slice();
        raw.splice(second, 0, move(4, "c", true));
        raw.splice(first, 0, move(8, "c", true));
        const local = replay(base, raw, true);
        assert.deepEqual(local.project, control.project);
        const latest = structuredClone(base);
        latest.revision++;
        Object.assign(latest.data.projects[1].rootTasks[0], {
          owner: "p0",
          start: d(4),
          rate,
          days: rate,
        });
        let result;
        trials++;
        try {
          result = replay(latest, rebaseActions(base, local));
        } catch (e) {
          assert.match(e.message, /第 .* 步未完成/);
          blocked++;
          continue;
        }
        if (
          JSON.stringify(result.project.rootTasks[2]) !==
          JSON.stringify(p.rootTasks[2])
        )
          failures.push({
            kind,
            rate,
            first,
            second,
            task: result.project.rootTasks[2],
          });
      }
}
console.log({
  trials,
  blocked,
  failed: failures.length,
  groups: [...new Set(failures.map((f) => f.kind))],
  first: failures[0],
});
assert.equal(failures.length, 0);
