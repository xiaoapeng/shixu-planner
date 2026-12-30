import assert from "node:assert/strict";
import { studioGraph, normalizeStudio } from "../../src/domain/studioOrder.ts";
import { studioChanges } from "../../src/domain/versionTree.ts";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
const old = sample(),
  p = old.projects[0];
old.calendar = {};
const tasks = [..."abcdef"];
const edges = [];
for (let i = 0; i < tasks.length; i++)
  for (let j = i + 1; j < tasks.length; j++) edges.push([tasks[i], tasks[j]]);
let tested = 0,
  reordered = 0,
  changed = 0;
for (let seed = 0; seed < 32768; seed++) {
  const nodes = new Map();
  const projects = ["da", "eb", "fc"].map((pair, i) => {
    const features = [...pair].map((id) => {
      const task = {
        id,
        name: id,
        owner: "p2",
        start: "",
        days: 0.1,
        rate: 0.1,
      };
      const shell = { id: "g" + id, name: "父级", color: i, tasks: [task] };
      nodes.set(id, task);
      nodes.set(shell.id, shell);
      return shell;
    });
    return {
      ...p,
      id: "q" + i,
      name: "项目" + i,
      features,
      rootTasks: [],
      marks: [],
      phases: [],
      from: "2027-01-01",
      to: "2027-03-31",
    };
  });
  for (const [index, [from, to]] of edges.entries())
    if (seed & (1 << index)) {
      const node = nodes.get((index % 3 ? "g" : "") + to);
      (node.predecessors ??= []).push({
        id: (index % 2 ? "g" : "") + from,
        lag: index % 2,
        type: ["FS", "SS", "FF", "SF"][index % 4],
      });
    }
  if (seed % 2) projects.reverse();
  const before = { ...old, projects };
  const graph = studioGraph(before);
  const expanded = {
    ...before,
    projects: projects.map((q) => {
      const layout = normalizeStudio(before, q);
      const via = normalizeStudio(before, q, graph);
      assert.deepEqual(via, layout, "旧布局 " + seed);
      if (layout.order[0] !== q.features[0].tasks[0].id) reordered++;
      return { ...q, studio: layout };
    }),
  };
  const active = {
    ...before,
    projects: expanded.projects.map((q) => {
      const reversed = {
        ...q,
        studio: { ...q.studio, order: q.studio.order.slice().reverse() },
      };
      const layout = normalizeStudio(before, reversed);
      return { ...q, studio: { ...layout, batches: [layout.order.slice()] } };
    }),
  };
  const left = seed % 4 < 2 ? before : active,
    right = left === before ? active : before;
  const result = studioChanges(left, right);
  assert.deepEqual(
    result,
    studioChanges(
      left === before ? expanded : active,
      right === before ? expanded : active,
    ),
  );
  assert.equal(result.size, 6);
  for (const row of result.values()) if (row.priority) changed++;
  if (seed % 701 === 0)
    for (const d of [before, active]) validate(JSON.parse(JSON.stringify(d)));
  tested++;
}
console.log({ tested, reordered, changed });
