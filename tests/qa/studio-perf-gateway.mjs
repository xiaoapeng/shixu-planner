import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  affectedStudioLayouts,
  reconcileStudio,
} from "../../src/domain/studioReconcile.ts";
import { validate } from "../../src/server/validate.ts";
const make = (id, n) => ({
  id,
  name: id,
  from: "2027-01-01",
  to: "2027-12-31",
  phases: [],
  marks: [],
  features: [],
  rootTasks: Array.from({ length: n }, (_, i) => ({
    id: id + "_" + i,
    name: "事项" + i,
    owner: "",
    start: "2027-01-05",
    days: 1,
    rate: 1,
  })),
});
const layout = (p) => ({
  order: p.rootTasks.map((t) => t.id),
  batches: [],
  fixed: [],
});
const records = [];
for (const [count, size] of [
  [8, 8],
  [20, 50],
  [50, 50],
])
  for (const late of [false, true]) {
    const before = sample(),
      front = make("front", 1),
      gate = make("gate", 1);
    before.calendar = {};
    front.rootTasks[0].owner = "p0";
    gate.rootTasks[0].start = "2027-01-04";
    const rest = Array.from({ length: count }, (_, j) => {
      const p = make("pjt" + j, size);
      p.rootTasks[0].predecessors = [{ id: "gate_0", lag: 0, type: "FS" }];
      p.studio = layout(p);
      return p;
    });
    before.projects = [front, ...(late ? [...rest, gate] : [gate, ...rest])];
    const after = structuredClone(before);
    after.projects[0].rootTasks[0].start = "2027-01-06";
    after.projects[0].studio = layout(front);
    // Count reads separately so instrumentation does not skew the timings.
    const probe = structuredClone(after);
    let reads = 0;
    Object.defineProperty(probe.projects[0], "phases", {
      get() {
        reads++;
        return [];
      },
      enumerable: true,
    });
    assert.deepEqual(affectedStudioLayouts(probe, "front"), []);
    const previewReads = reads;
    reads = 0;
    reconcileStudio(before, probe);
    const saveReads = reads;
    assert.deepEqual(probe, after);
    const rec = { count, size, late, previewReads, saveReads };
    const cpu = process.threadCpuUsage ?? process.cpuUsage;
    for (const [name, run] of Object.entries({
      preview: (data) => affectedStudioLayouts(data, "front"),
      save: (data) => {
        reconcileStudio(before, data);
        return data;
      },
      validate: (data) => validate(data, before),
    })) {
      const times = [];
      for (let i = 0; i < 4; i++) {
        const data = structuredClone(after);
        const base = cpu();
        const result = run(data);
        const elapsed = cpu(base);
        if (i) times.push((elapsed.user + elapsed.system) / 1000);
        if (name === "preview") assert.deepEqual(result, []);
        else
          assert.deepEqual(
            result.projects.map((p) => p.studio),
            after.projects.map((p) => p.studio),
          );
      }
      rec[name] = +times.sort((a, b) => a - b)[1].toFixed(1);
    }
    records.push(rec);
  }
console.table(records);
