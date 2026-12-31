// Node 24+. Optional arguments: number of affected projects and unrelated tasks.
import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import {
  affectedStudioLayouts,
  studioBatchSplits,
} from "../../src/domain/studioReconcile.ts";
import { run } from "../../src/ui/studio/draft.ts";
const total = Number(process.argv[3] ?? 3000);
const sizes = process.argv[2] ? [Number(process.argv[2])] : [30, 80];
const day = "2027-01-04";
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const task = (id, o = {}) => ({
  id,
  name: id,
  owner: "u",
  start: "",
  days: 1,
  rate: 1,
  ...o,
});
const project = (id, rootTasks) => ({
  id,
  name: id,
  rootTasks,
  from: day,
  to: "2028-12-31",
  features: [],
  phases: [],
  marks: [],
});
const people = [
  { id: "u", name: "张三", rate: 1, color: 0, role: "开发", windows: [] },
];
const now = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};
const median = (a) => a.toSorted((a, b) => a - b)[a.length >> 1].toFixed(2);

for (const n of sizes) {
  const p = project("p", [
    task("a", { predecessors: range(n, (i) => ({ id: "y" + i, lag: 0 })) }),
    task("b"),
  ]);
  const peers = range(n, (i) => {
    const ids = ["x", "z", "w", "y"].map((id) => id + i);
    const q = project(
      "q" + i,
      ids.map((id, j) =>
        task(id, j ? {} : { predecessors: [{ id: "b", lag: 0 }] }),
      ),
    );
    q.studio = { order: ids, batches: [ids.slice(0, 3)], fixed: [] };
    return q;
  });
  const r = project(
    "r",
    range(total, (i) => task("r" + i)),
  );
  const d = validate({ projects: [p, ...peers, r], people, calendar: {} });
  const d2 = run(d, "p", day, { kind: "link", id: "a", target: "b" });
  for (const data of [d, d2]) {
    let reads = 0;
    Object.defineProperty(data.projects.at(-1).rootTasks[0], "predecessors", {
      configurable: true,
      get() {
        reads++;
        return undefined;
      },
    });
    let a = [],
      changes;
    for (let i = 0; i < 4; i++) {
      reads = 0;
      const start = now();
      changes = affectedStudioLayouts(data, "p");
      a.push(now() - start);
    }
    assert.equal(changes.length, data === d2 ? n : 0);
    for (const { project, before, after } of changes) {
      const suffix = project.id.slice(1);
      assert.deepEqual(studioBatchSplits(before.batches, after.batches), [
        {
          number: 1,
          detached: ["x" + suffix],
          groups: [["z" + suffix, "w" + suffix]],
        },
      ]);
    }
    console.log({
      n,
      linked: data === d2,
      reads,
      projects: changes.length,
      split: changes.flatMap(({ before, after }) =>
        studioBatchSplits(before.batches, after.batches),
      ).length,
      ms: median(a.slice(1)),
    });
  }
}
