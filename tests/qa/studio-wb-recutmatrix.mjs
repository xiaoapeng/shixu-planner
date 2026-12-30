import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { replay, rebaseActions } from "../../src/ui/studio/draft.ts";
const order = [..."abcde"];
const permutations = (a) =>
  a.length
    ? a.flatMap((id) =>
        permutations(a.filter((t) => t !== id)).map((left) => [id, ...left]),
      )
    : [[]];
const all = permutations(order),
  signature = (p) =>
    p.studio.batches
      .map((group) => [...group].sort().join(""))
      .sort()
      .join("|");
const data = sample(),
  p = data.projects[0];
data.calendar = {};
const first = "2027-01-04";
Object.assign(p, {
  from: first,
  to: "2027-03-31",
  features: [],
  phases: [],
  marks: [],
  studio: { order, batches: [order], fixed: [] },
  rootTasks: order.map((id) => ({
    id,
    name: id,
    owner: "p2",
    days: 0.6,
    rate: 1,
    start: "",
  })),
});
data.projects = [
  p,
  {
    ...p,
    id: "q",
    name: "外部",
    studio: undefined,
    rootTasks: [
      { ...p.rootTasks[0], id: "ext", start: first, days: 0.3, rate: 0.3 },
    ],
  },
];
const base = { data, revision: 2, pid: p.id, day: "2026-12-30" };
const stats = {};
for (const mode of ["fix", "detach", "one", "all"]) {
  const report = (stats[mode] = {
    changed: 0,
    blocked: 0,
    silent: 0,
    falsePositive: 0,
    total: 0,
  });
  for (const id of order) {
    const raw =
      mode === "fix"
        ? { kind: "fix", id, owner: "p2", from: first, to: first, rate: 0.2 }
        : { kind: "split", mode, id };
    const original = replay(base, [raw], true),
      expected = signature(original.project);
    const commands = rebaseActions(base, original);
    for (const priority of all) {
      const remote = structuredClone(base);
      remote.revision++;
      remote.data.projects[0].studio = {
        order: priority,
        batches: [priority],
        fixed: [],
      };
      const different =
        signature(replay(remote, [raw], true).project) !== expected;
      report.total++;
      if (different) report.changed++;
      let latest;
      try {
        latest = replay(remote, commands);
      } catch (error) {
        assert.match(error.message, /批次|成员|重新选择|拆分/);
        report.blocked++;
        if (!different) report.falsePositive++;
        continue;
      }
      assert.deepEqual(latest.project.studio.order, priority);
      if (signature(latest.project) !== expected) report.silent++;
    }
  }
}
console.table(stats);
for (const r of Object.values(stats)) {
  assert.equal(r.silent, 0);
  assert.equal(r.falsePositive, 0);
}
