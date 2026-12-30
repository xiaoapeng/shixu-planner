import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { studioGraph, normalizeStudio } from "../../src/domain/studioOrder.ts";
import { studioChanges } from "../../src/domain/versionTree.ts";
for (const count of [1, 10, 50]) {
  const data = sample(),
    template = data.projects[0];
  data.calendar = {};
  data.projects = Array.from({ length: count }, (_, i) => ({
    ...template,
    id: "proj" + i,
    name: "项目" + i,
    features: [],
    marks: [],
    phases: [],
    rootTasks: Array.from({ length: 2000 / count }, (_, j) => ({
      id: "t" + i + "x" + j,
      name: "任务",
      owner: "p2",
      days: 1,
      rate: 1,
      start: "",
    })),
  }));
  const before = validate(data),
    draft = structuredClone(before);
  for (const p of draft.projects) {
    const ids = p.rootTasks.map((t) => t.id);
    p.studio = { order: ids, batches: [ids], fixed: [] };
  }
  const after = validate(draft, before);
  let scans = 0;
  const proxy = {
    ...before,
    projects: before.projects.map((p, i) =>
      i
        ? p
        : {
            ...p,
            get phases() {
              scans++;
              return p.phases;
            },
          },
    ),
  };
  const plain = () => studioChanges(before, after);
  const combined = () => {
    const graph = studioGraph(before);
    const projects = before.projects.map((p) => ({
      ...p,
      studio: normalizeStudio(before, p, graph),
    }));
    return studioChanges({ ...before, projects }, after);
  };
  const observed = studioChanges(proxy, after);
  assert.equal(observed.size, 2000);
  assert.deepEqual(observed, combined());
  function median(fn) {
    const values = [];
    for (let i = 0; i < 5; i++) {
      const t = process.threadCpuUsage();
      const result = fn();
      const { user, system } = process.threadCpuUsage(t);
      assert.equal(result.size, 2000);
      values.push((user + system) / 1000);
    }
    return values.sort((a, b) => a - b)[2];
  }
  console.log({
    count,
    scans,
    normalMs: median(plain),
    sharedMs: median(combined),
  });
}
