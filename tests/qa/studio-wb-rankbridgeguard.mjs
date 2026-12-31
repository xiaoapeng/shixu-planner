import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { replay, rebaseActions } from "../../src/ui/studio/draft.ts";
const n = Number(process.env.STUDIO_PAIR_COUNT || 3);
assert.ok(Number.isInteger(n) && n > 0 && n <= 166);
const task = (id) => ({
  id,
  name: id,
  owner: "p2",
  days: 1,
  rate: 1,
  start: "",
});
const pairs = Array.from({ length: n }, (_, i) => ["a" + i, "b" + i]);
const order = pairs.flat();
const p = {
  id: "p",
  name: "计划",
  from: "2027-01-01",
  to: "2027-06-30",
  features: [],
  phases: [],
  marks: [],
  rootTasks: order.map(task),
  studio: { order, batches: [], fixed: [] },
};
const base = {
  pid: "p",
  day: p.from,
  revision: 2,
  data: validate({ calendar: {}, people: sample().people, projects: [p] }),
};
let checked = 0;
for (const round of [false, true]) {
  const actions = pairs.flatMap(([a, b]) => [
    ...(round ? [{ kind: "assign", ids: [a, b], owner: "p0" }] : []),
    { kind: "priority", id: a, target: b },
    ...(round ? [{ kind: "assign", ids: [b, a], owner: "p2" }] : []),
  ]);
  const local = replay(base, actions, true);
  const commands = rebaseActions(base, local);
  for (const size of [1, 5])
    for (const shape of ["tasks", "parent", "summary"])
      for (const branch of ["through", "in", "out", "none"]) {
        const peer = structuredClone(base);
        peer.revision++;
        if (round)
          peer.data.projects[0].studio.batches = structuredClone(pairs);
        const q = {
          ...p,
          id: "q",
          name: "外项",
          rootTasks: Array.from({ length: size }, (_, i) => task("x" + i)),
        };
        delete q.studio;
        peer.data.projects.push(q);
        if (branch === "through" || branch === "out")
          q.rootTasks[0].predecessors = [{ id: "a" + (n - 1), lag: 0 }];
        for (let i = 1; i < size; i++)
          q.rootTasks[i].predecessors = [{ id: "x" + (i - 1), lag: 0 }];
        const primary = peer.data.projects[0];
        let to = primary.rootTasks.at(-1);
        if (shape === "parent") {
          primary.features = [
            {
              id: "inside",
              color: 0,
              name: "特性",
              tasks: [primary.rootTasks.pop()],
            },
          ];
          to = primary.features[0];
        }
        if (shape === "summary") {
          q.features = [
            { id: "outside", color: 0, name: "外项特性", tasks: q.rootTasks },
          ];
          q.rootTasks = [];
        }
        if (branch === "through" || branch === "in")
          to.predecessors = [
            { id: shape === "summary" ? "outside" : "x" + (size - 1), lag: 0 },
          ];
        peer.data = validate(peer.data);
        const before = structuredClone(peer);
        const step = round ? 3 * n - 1 : n;
        if (branch === "through") {
          assert.throws(
            () => replay(peer, commands),
            new RegExp("第 " + step + " 步未完成.*前置"),
          );
        } else {
          const out = replay(peer, commands);
          assert.deepEqual(
            out.project.studio.order,
            local.project.studio.order,
          );
          assert.deepEqual(
            out.project.studio.batches,
            local.project.studio.batches,
          );
          assert.deepEqual(
            out.actions.map((a) => a.kind),
            Array(n).fill("priority"),
          );
        }
        assert.deepEqual(peer, before);
        checked++;
      }
}
console.log({ checked, n });
