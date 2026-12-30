import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { studioChanges } from "../../src/domain/versionTree.ts";
for (const width of [5, 36])
  for (const n of [300, 1000, 2000, 4000]) {
    const data = sample(),
      p = data.projects[0];
    data.projects = [p];
    data.calendar = {};
    p.features = [];
    p.marks = [];
    p.phases = [];
    const ids = Array.from({ length: n }, (_, i) =>
      ("x" + i).padEnd(width, "-"),
    );
    p.rootTasks = ids.map((id) => ({
      id,
      name: "任务",
      owner: "p2",
      start: "",
      days: 1,
      rate: 1,
    }));
    p.studio = { order: ids, batches: [ids], fixed: [] };
    const before = validate(data);

    const ms = {};
    for (const mode of ["same", "reverse", "remove"]) {
      const edited = structuredClone(before);
      const project = edited.projects[0];
      project.name += "改名";
      if (mode === "reverse") {
        project.studio.order.reverse();
        project.studio.batches[0].reverse();
      }
      if (mode === "remove") project.studio.batches[0].pop();
      const after = validate(edited, before);
      const rows = studioChanges(before, after);
      assert.equal(rows.size, mode === "same" ? 0 : n);
      for (const row of rows.values()) {
        assert.equal(!!row.batch, mode === "remove");
        assert.equal(!!row.priority, mode === "reverse");
      }
      const readings = [];
      for (let i = 0; i < 7; i++) {
        const t = process.threadCpuUsage();
        const result = studioChanges(before, after);
        const { user, system } = process.threadCpuUsage(t);
        assert.equal(result.size, rows.size);
        readings.push((user + system) / 1000);
      }
      ms[mode] = readings.sort((a, b) => a - b)[3];
    }
    console.log({
      width,
      n,
      bytes: Buffer.byteLength(JSON.stringify(before)),
      ms,
    });
  }
