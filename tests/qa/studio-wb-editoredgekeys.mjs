import assert from "node:assert/strict";
import { mergeDraft } from "../../src/ui/draft.ts";
const failures = [];
let count = 0;
for (const scope of ["task", "phase", "all"])
  for (const type of ["FS", "SS", "FF", "SF"])
    for (const lag of [0, 1, 2])
      for (const reversed of [false, true]) {
        const phase = scope === "phase";
        const task = {
          id: "a",
          name: "任务",
          start: "",
          owner: "",
          days: 1,
          rate: 1,
        };
        const edge = { id: "b", type, lag };
        const before = { ...task, predecessors: [{ lag: 0, type, id: "b" }] };
        const local = { ...task, predecessors: [{ lag: 1, type, id: "b" }] };
        const latest = {
          ...task,
          predecessors: [reversed ? edge : { lag, type, id: "b" }],
        };
        const ids = scope === "all" ? undefined : new Set(phase ? ["b"] : []);
        const result = mergeDraft(before, local, latest, [], ids);
        const want = lag === 2 ? [phase ? "phaseDeadline" : "constraints"] : [];
        if (JSON.stringify(result.conflicts) !== JSON.stringify(want))
          failures.push({
            scope,
            type,
            lag,
            reversed,
            conflicts: result.conflicts,
          });
        assert.deepEqual(result.draft.predecessors, local.predecessors);
        count++;
      }
console.log({ count, failed: failures.length, examples: failures.slice(0, 3) });
assert.equal(failures.length, 0);
