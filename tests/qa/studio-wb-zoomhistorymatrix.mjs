import assert from "node:assert/strict";
import { assignmentHistory } from "../../src/ui/studio/assignment.ts";
const ids = [..."abc"];
const members = (batch) => batch.slice().sort().join("");
const layouts = new Map();
function collect(order, remaining, groups) {
  if (!remaining.length) {
    const key = groups
      .map((group) => group.join(""))
      .sort()
      .join(",");
    layouts.set(key, { order, batches: groups, fixed: [] });
    return;
  }
  for (const id of remaining) {
    const tail = remaining.filter((v) => v !== id),
      next = [...order, id];
    collect(next, tail, groups);
    collect(next, tail, [...groups, [id]]);
    if (groups.length && groups.at(-1).at(-1) === order.at(-1))
      collect(next, tail, [...groups.slice(0, -1), [...groups.at(-1), id]]);
  }
}
collect([], ids, []);
const project = (studio, skip) => ({
  studio,
  features: [{ id: "f", tasks: [{ id: "a", owner: "p0", start: "" }] }],
  rootTasks: ["b", "c"].map((id) => ({
    id,
    owner: id === "b" && skip ? "" : "p0",
    start: id === "c" && skip ? "2027-02-01" : "",
  })),
});
let count = 0;
const actions = [{ kind: "priority", id: "c", target: "b" }];
for (const before of layouts.values()) {
  const domain = ids.filter(
    (id) => !before.batches.some((group) => group.slice(1).includes(id)),
  );
  for (let t = 0; t < 3 ** domain.length; t++) {
    const starts = new Map();
    domain.forEach((id, i) => {
      const n = Math.floor(t / 3 ** i) % 3;
      if (n) starts.set(id, n === 1 ? "" : "2027-02-1" + (i + 1));
    });
    const old = {
      project: project(before, false),
      actions: [],
      stepOffset: 2,
      starts,
    };
    for (const after of layouts.values())
      for (const skip of [false, true]) {
        const next = { project: project(after, skip), actions: [] };
        const [restored] = assignmentHistory([old], [next], [3], actions);
        const expected = new Map();
        for (const [id, value] of starts) {
          const original = before.batches.find(
            (g) => g.length > 1 && g.includes(id),
          );
          const group = after.batches.find(
            (g) => g.length > 1 && g.includes(id),
          );
          if (Boolean(group) !== Boolean(original)) continue;
          if (group && members(group) !== members(original)) continue;
          const leader = group?.[0] ?? id;
          if (!skip || leader === "a") expected.set(leader, value);
        }
        assert.deepEqual(restored.starts ?? new Map(), expected);
        assert.equal("startMonths" in restored, false);
        count++;
      }
  }
}
console.log({ layouts: layouts.size, count });
