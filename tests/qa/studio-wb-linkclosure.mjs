import assert from "node:assert/strict";
import { dependencyGraph } from "../../src/domain/relations.ts";

// Compare the rebase overlay with a fresh graph. E and F are in another
// project. The feature edge may still connect A to C after removing A→C.
const edges = ["ab", "ac", "bc", "bd", "cd", "ce", "de", "ef"];
const types = ["FS", "SS", "FF", "SF"];
function build(mask, inherited) {
  const task = (id) => ({
    id,
    name: id,
    owner: "",
    start: "",
    days: 1,
    rate: 1,
    predecessors: edges.flatMap(([source, target], i) =>
      mask & (1 << i) && id === target
        ? [{ id: source, type: types[i % 4], lag: i }]
        : [],
    ),
  });
  const project = (id, features) => ({
    id,
    name: id,
    features,
    rootTasks: [],
    marks: [],
    phases: [],
    from: "2027-12-27",
    to: "2028-02-29",
  });
  const feature = (id, children) => ({
    id,
    name: id,
    color: 0,
    tasks: [...children].map(task),
  });
  return dependencyGraph([
    project("p", [
      feature("x", "ab"),
      {
        ...feature("y", "cd"),
        ...(inherited && { predecessors: [{ id: "x", lag: 1 }] }),
      },
    ]),
    project("q", [feature("z", "ef")]),
  ]);
}
let count = 0;
for (const inherited of [false, true]) {
  const graphs = Array.from({ length: 256 }, (_, mask) =>
    build(mask, inherited),
  );
  for (const [mask, original] of graphs.entries()) {
    for (const delta of [1, 2, 4, 8, 16, 31, 0x55, 0xaa, 255]) {
      const next = mask ^ delta;
      const links = new Map();
      for (let i = edges.length - 1; i >= 0; i--) {
        if (!(delta & (1 << i))) continue;
        const [from, to] = edges[i];
        if (!links.has(from)) links.set(from, new Map());
        links.get(from).set(to, Boolean(next & (1 << i)));
      }
      for (const id of ["a", "b", "c", "d", "x", "y", ["a", "d"]]) {
        assert.deepEqual(
          original.successors(id, links),
          graphs[next].successors(id),
          JSON.stringify({ mask, next, inherited, id }),
        );
        count++;
      }
    }
  }
}
console.log({ count });
