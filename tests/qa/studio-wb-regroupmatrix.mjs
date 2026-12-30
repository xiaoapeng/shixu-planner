import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  projectSignature,
  replay,
  rebaseActions,
} from "../../src/ui/studio/draft.ts";
const order = [..."abcd"];
const permutations = (a) =>
  a.length
    ? a.flatMap((id) =>
        permutations(a.filter((b) => b !== id)).map((rest) => [id, ...rest]),
      )
    : [[]];
const orders = permutations(order);
const signature = (p) =>
  p.studio.batches
    .map((g) => [...g].sort().join(""))
    .sort()
    .join("|");
const curve = process.env.STUDIO_CHANGED_LOAD === "1";
const assigned = curve || process.env.STUDIO_ALREADY_ASSIGNED === "1";
let count = 0,
  changed = 0,
  blocked = 0,
  silent = 0,
  falsePositive = 0;
const examples = [];
for (let dated = 0; dated < 16; dated++)
  for (let selected = 1; selected < 16; selected++) {
    const data = sample(),
      p = data.projects[0];
    data.calendar = {};
    Object.assign(p, {
      from: "2027-01-04",
      to: "2027-03-31",
      features: [],
      phases: [],
      marks: [],
      studio: { order, fixed: [], batches: [] },
      rootTasks: order.map((id, i) => ({
        id,
        name: id,
        days: 0.57,
        rate: 0.57,
        ...(curve ? { profile: [0.31, 0.26] } : {}),
        owner: "",
        start: dated & (1 << i) ? "2027-01-0" + (4 + i) : "",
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
          {
            ...p.rootTasks[3],
            id: "ext",
            start: "2027-01-04",
            days: 0.37,
            rate: 0.37,
            owner: "p2",
          },
        ],
      },
    ];
    const base = { data, revision: 2, pid: p.id, day: "2026-12-30" };
    const ids = order.filter((_, i) => selected & (1 << i));
    const raw = { kind: "assign", ids, owner: "p2" };
    const initial = replay(base, [raw], true);
    const commands = rebaseActions(base, initial);
    const expected = signature(initial.project);
    for (const priority of orders) {
      const other = structuredClone(base);
      other.revision++;
      other.data.projects[0].studio.order = priority;
      const applied = replay(other, [raw], true).project;
      const actual = signature(applied);
      if (assigned) other.data.projects[0] = applied;
      if (curve)
        other.data.projects[0].rootTasks.find((t) => t.id === ids[0]).profile =
          [0.26, 0.31];
      count++;
      if (actual !== expected) changed++;
      let result;
      try {
        result = replay(other, commands);
      } catch (e) {
        if (!/批次|重新选择|分组|划选/.test(e.message)) throw e;
        blocked++;
        if (!curve && actual === expected) falsePositive++;
        continue;
      }
      assert.deepEqual(result.project.studio.order, priority);
      if (assigned && !curve && actual === expected)
        assert.equal(result.actions.length, 0);
      assert.equal(
        projectSignature(
          replay(other, JSON.parse(JSON.stringify(result.actions)), true)
            .project,
        ),
        projectSignature(result.project),
      );
      if (curve || signature(result.project) !== expected) {
        silent++;
        if (examples.length < 4)
          examples.push({ dated, ids, priority, expected, actual });
      }
    }
  }
console.log({
  assigned,
  curve,
  count,
  changed,
  blocked,
  silent,
  falsePositive,
  examples,
});
assert.equal(silent, 0);
assert.equal(falsePositive, 0);
