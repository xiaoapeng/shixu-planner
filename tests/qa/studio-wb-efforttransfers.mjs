import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  replay,
  rebaseActions,
  projectSignature,
} from "../../src/ui/studio/draft.ts";

// Keep the priority edit observable even when the peer has saved all estimates and assignments.
const secondOwner = process.env.STUDIO_CHAIN_SECOND_OWNER;
const double = process.env.STUDIO_CHAIN_DOUBLE === "1";
const partial = process.env.STUDIO_CHAIN_PARTIAL || "a";
assert.ok(["a", "b", "ab"].includes(partial));
if (partial.includes("b")) assert.ok(double);
const twoGroups = process.env.STUDIO_CHAIN_TWO_GROUPS === "1";
const order = twoGroups ? [..."abxefcd"] : [..."abcd"];
const selections = twoGroups ? [[..."abef"]] : [["a"], ["a", "b"]];
const failures = [];
let total = 0;
const roundTrip = process.env.STUDIO_CHAIN_ROUND === "1";
const repeatOwners = process.env.STUDIO_CHAIN_REPEAT === "1";
const reverse = process.env.STUDIO_CHAIN_REVERSE === "1";
const prefix = process.env.STUDIO_CHAIN_PREFIX === "1";
const guard = process.env.STUDIO_CHAIN_GUARD;
const guards = {
  owner: (t) => {
    t.owner = "p7";
  },
  date: (t) => {
    t.start = "2027-01-11";
  },
  load: (t) => {
    t.days = 5;
  },
  middle: (t) => {
    t.days = t.days === 3 ? 2 : 0.15;
  },
  curve: (t) => {
    t.profile = [0.11, 0.04];
  },
};
if (guard) assert.ok(Object.hasOwn(guards, guard));
for (const ids of selections)
  for (const trim of [false, true])
    for (const prior of roundTrip ? ["p2"] : ["", "p1"])
      for (const count of [1, 2, 3, 4]) {
        if ((reverse || secondOwner || double) && ids.length < 2) continue;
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
          studio: { order, batches: [], fixed: [] },
          rootTasks: order.map((id) => ({
            id,
            name: id,
            days: 1,
            rate: 1,
            owner: id === "b" && secondOwner ? secondOwner : prior,
            start: "",
            ...(trim ? { profile: [0.15, 0.65, 0.2] } : {}),
          })),
        });
        const base = { data, pid: p.id, revision: 2, day: "2027-01-01" };
        const assigns = Array.from({ length: count }, (_, i) => ({
          kind: "assign",
          ids,
          owner:
            "p" + (roundTrip ? 3 - (i % 2) : 2 + (repeatOwners ? i % 2 : i)),
        }));
        for (let first = 0; first <= count; first++)
          for (let last = first; last <= count; last++) {
            const actions = assigns.slice();
            actions.splice(last, 0, {
              kind: "effort",
              id: "a",
              days: trim ? 0.8 : 3,
            });
            actions.splice(first, 0, {
              kind: "effort",
              id: "a",
              days: trim ? 0.15 : 2,
            });
            if (double) {
              actions.unshift({
                kind: "effort",
                id: "b",
                days: trim ? 0.6 : 3,
              });
              actions.splice(actions.indexOf(assigns.at(-1)) + 1, 0, {
                kind: "effort",
                id: "b",
                days: trim ? 0.75 : 4,
              });
            }
            const rank = { kind: "priority", id: "c", target: "d" };
            if (process.env.STUDIO_CHAIN_BETWEEN === "1")
              actions.splice(actions.indexOf(assigns[0]) + 1, 0, rank);
            else actions.push(rank);
            const local = replay(base, actions, true);
            for (
              let skip = prefix ? 1 : 0;
              skip < (prefix ? actions.length - 1 : 1);
              skip++
            ) {
              const ranked = actions.indexOf(rank) < skip;
              const commands = rebaseActions(base, local, skip);
              const accepted = skip
                ? replay(base, local.actions.slice(0, skip), true).project
                : p;
              for (const complete of [false, true]) {
                if (reverse && !complete) continue;
                const peer = structuredClone(base);
                peer.revision++;
                peer.data.projects[0] = structuredClone(accepted);
                const q = peer.data.projects[0];
                if (complete) {
                  q.rootTasks = structuredClone(local.project.rootTasks);
                  q.studio.batches = structuredClone(
                    local.project.studio.batches,
                  );
                } else {
                  for (const key of partial) {
                    const pos = order.indexOf(key);
                    q.rootTasks[pos] = {
                      ...structuredClone(local.project.rootTasks[pos]),
                      owner: accepted.rootTasks[pos].owner,
                    };
                  }
                }
                if (guard) {
                  if (guard === "date" && !q.rootTasks[0].owner) continue;
                  guards[guard](q.rootTasks[0]);
                }
                const expected = structuredClone(local.project);
                if (reverse) {
                  const prefixIds = twoGroups ? [..."fexba"] : ["b", "a"];
                  q.studio.batches = twoGroups
                    ? [
                        ["f", "e"],
                        ["b", "a"],
                      ]
                    : [["b", "a"]];
                  q.studio.order = [...prefixIds, ...(ranked ? "dc" : "cd")];
                  expected.studio.order = [...prefixIds, "d", "c"];
                  expected.studio.batches = structuredClone(q.studio.batches);
                }
                total++;
                try {
                  if (guard) {
                    assert.throws(
                      () => replay(peer, commands),
                      /第 \d+ 步未完成/,
                    );
                    continue;
                  }
                  const out = replay(peer, commands);
                  assert.equal(
                    projectSignature(out.project),
                    projectSignature(expected),
                  );
                  if (complete)
                    assert.deepEqual(
                      out.actions.map((a) => a.kind),
                      ranked ? [] : ["priority"],
                    );
                } catch (e) {
                  failures.push({
                    ids,
                    trim,
                    prior,
                    count,
                    first,
                    last,
                    skip,
                    complete,
                    error: e.message.slice(0, 90),
                  });
                }
              }
            }
          }
      }
console.log({
  total,
  failures: failures.length,
  examples: [false, true].map((complete) =>
    failures.find((f) => f.complete === complete),
  ),
});
assert.equal(failures.length, 0);
