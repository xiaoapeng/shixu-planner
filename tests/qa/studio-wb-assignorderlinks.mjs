import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  replay,
  replayWithSteps,
  rebaseActions,
  projectSignature,
} from "../../src/ui/studio/draft.ts";
const estimate = process.env.STUDIO_COMBINED_ESTIMATE;
const secondOwner = process.env.STUDIO_COMBINED_SECOND_OWNER;
const middle = process.env.STUDIO_COMBINED_MIDDLE === "1";
if (estimate || middle) assert.ok(["a", "b"].includes(estimate));
const errors = [];
const edgeFirst = process.env.STUDIO_COMBINED_RANK_FIRST !== "1";
let checked = 0,
  protectedRanks = 0;
for (const initial of ["p2", "p1", ""])
  for (const reverse of [true, false])
    for (const n of [2, 3, 4])
      for (const edge of ["link", "unlink"])
        for (const src of ["a", "b"])
          for (const between of [0, 1, 2, 3, 4])
            for (const rank of [0, 1, 2, 3, 4]) {
              if (rank > n || between > n || (estimate && rank === 0)) continue;
              const data = sample(),
                p = data.projects[0];
              data.projects = [p];
              data.calendar = {};
              Object.assign(p, {
                from: "2027-01-01",
                to: "2027-03-31",
                features: [],
                marks: [],
                phases: [],
                studio: { order: [..."abcd"], batches: [], fixed: [] },
                rootTasks: [..."abcd"].map((id) => ({
                  id,
                  name: id,
                  owner: id === "b" ? (secondOwner ?? initial) : initial,
                  start: "",
                  days: 1,
                  rate: 1,
                })),
              });
              const base = { data, pid: p.id, revision: 2, day: "2027-01-01" };
              const dep = { id: src, type: "FS", lag: 0 };
              if (edge === "unlink") p.rootTasks[2].predecessors = [dep];
              const actions = [];
              for (let i = 0; i <= n; i++) {
                if (i === between && edgeFirst)
                  actions.push({ kind: edge, id: src, target: "c" });
                if (i === rank)
                  actions.push({ kind: "priority", id: "a", target: "b" });
                if (i === between && !edgeFirst)
                  actions.push({ kind: edge, id: src, target: "c" });
                if (i < n)
                  actions.push({
                    kind: "assign",
                    ids: i >= rank ? [..."ba"] : [..."ab"],
                    owner: i === n - 1 ? "p2" : i % 2 ? "p1" : "p0",
                  });
              }
              if (estimate) {
                actions.unshift({ kind: "effort", id: estimate, days: 2 });
                actions.push({ kind: "effort", id: estimate, days: 3 });
              }
              const local = replay(base, actions, true);
              for (
                let skip = 0;
                skip < (middle ? 1 : local.actions.length);
                skip++
              ) {
                const peer = structuredClone(base);
                peer.revision++;
                const q = (peer.data.projects[0] = structuredClone(
                  skip
                    ? replay(base, local.actions.slice(0, skip), true).project
                    : p,
                ));
                if (reverse) q.studio.order = [..."bacd"];
                q.rootTasks[0].owner = q.rootTasks[1].owner = "p2";
                q.studio.batches = [q.studio.order.slice(0, 2)];
                if (estimate)
                  q.rootTasks.find((t) => t.id === estimate).days = middle
                    ? 2
                    : 3;
                const commands = rebaseActions(base, local, skip);
                const before = JSON.stringify(peer);
                checked++;
                try {
                  if (middle) {
                    assert.throws(
                      () => replayWithSteps(peer, commands, false, []),
                      /第 \d+ 步未完成/,
                    );
                    assert.equal(JSON.stringify(peer), before);
                    continue;
                  }
                  if (
                    rank === 0 &&
                    skip <= Number(between === 0 && edgeFirst)
                  ) {
                    // An independent rank edit preceded grouping. The peer has since merged the same two tasks.
                    assert.throws(
                      () => replayWithSteps(peer, commands, false, []),
                      /批次成员已变化/,
                    );
                    assert.equal(JSON.stringify(peer), before);
                    protectedRanks++;
                    continue;
                  }
                  const result = replayWithSteps(peer, commands, false, []);
                  assert.equal(
                    projectSignature(result.draft.project),
                    projectSignature(local.project),
                  );
                  assert.ok(
                    !result.draft.actions.some(
                      (a) => a.kind === "assign" || a.kind === "effort",
                    ),
                  );
                  assert.equal(JSON.stringify(peer), before);
                } catch (e) {
                  errors.push({
                    initial,
                    secondOwner,
                    reverse,
                    n,
                    edge,
                    src,
                    between,
                    rank,
                    skip,
                    message: e.message.slice(0, 85),
                  });
                }
              }
            }
console.log({
  checked,
  protectedRanks,
  failed: errors.length,
  examples: errors.slice(0, 3),
});
assert.equal(errors.length, 0);
