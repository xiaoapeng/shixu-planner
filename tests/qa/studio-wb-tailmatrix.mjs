import { sample } from "../../src/domain/sample.ts";
import { replay, rebaseActions } from "../../src/ui/studio/draft.ts";
import assert from "node:assert/strict";
const d = (i) => "2027-01-" + String(i).padStart(2, "0");
const prefix = [
  { kind: "move", ids: ["a", "b"], start: d(6) },
  { kind: "split", id: "a", mode: "all" },
  { kind: "move", ids: ["a"], start: d(4) },
];
const tests = {
  rank: [
    { kind: "priority", id: "c", target: "d" },
    { kind: "priority", id: "c", target: "d" },
  ],
  dates: [
    { kind: "move", ids: ["c"], start: d(8) },
    { kind: "move", ids: ["c"], start: d(4) },
  ],
  refit: [
    { kind: "move", ids: ["c"], start: d(8), refit: true },
    { kind: "move", ids: ["c"], start: d(4), refit: true },
  ],
  assign: [
    { kind: "assign", ids: ["c"], owner: "p3" },
    { kind: "assign", ids: ["c"], owner: "p0" },
  ],
  link: [
    { kind: "link", id: "c", target: "d" },
    { kind: "unlink", id: "c", target: "d" },
  ],
};
const failures = [];
for (const [kind, ops] of Object.entries(tests))
  for (const split of [false, true]) {
    const data = sample(),
      p = data.projects[0],
      ids = [..."abcd"];
    data.calendar = {};
    data.projects = [p];
    Object.assign(p, {
      from: d(1),
      to: d(31),
      features: [],
      marks: [],
      phases: [],
      rootTasks: ids.map((id, i) => ({
        id,
        name: id,
        owner: i < 2 ? "p2" : "p0",
        days: 1,
        rate: 1,
        start: d([4, 5, 4, 12][i]),
      })),
      studio: { order: ids, batches: [["a", "b"], ["c"]], fixed: [] },
    });
    const base = { data, day: "2026-12-30", pid: p.id, revision: 2 };
    const latest = structuredClone(base);
    latest.revision++;
    const q = latest.data.projects[0];
    if (kind === "rank") q.studio.order = [..."abdc"];
    if (kind === "dates") q.rootTasks[2].start = d(11);
    if (kind === "refit")
      latest.data.people[0].windows = [{ from: d(4), to: d(4), rate: 0.25 }];
    if (kind === "assign") q.rootTasks[2].owner = "p1";
    if (kind === "link") q.rootTasks[3].predecessors = [{ id: "c", lag: 0 }];
    const commands = split ? prefix : prefix.slice(0, 2);
    const past = [];
    const local = replay(base, [...commands, ...ops], true, past);
    assert.deepEqual(local.project, replay(base, commands, true).project);
    let result;
    try {
      result = replay(latest, rebaseActions(base, { ...local, past }));
    } catch (e) {
      assert.match(e.message, /步未完成/);
      console.log(kind, split, "blocked");
      continue;
    }
    const expected = replay(latest, commands, true).project;
    try {
      assert.deepEqual(result.project, expected);
    } catch {
      failures.push({
        kind,
        split,
        order: result.project.studio.order,
        task: result.project.rootTasks[2],
      });
    }
  }
console.log(failures);
assert.equal(failures.length, 0);
