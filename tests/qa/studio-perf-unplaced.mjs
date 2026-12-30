import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { preview } from "../../src/ui/studio/assignment.ts";
import { makeStudio } from "../../src/ui/studio/draft.ts";
import { studioScope } from "../../src/domain/studioCapacity.ts";
const start = "2027-01-04",
  day = "2026-12-30";
const cpu = process.threadCpuUsage ?? process.cpuUsage;
const report = [];
for (const count of [1, 20])
  for (const shared of [false, true]) {
    const data = sample();
    data.calendar = {};
    const project = (id, rootTasks) => ({
      id,
      name: id,
      rootTasks,
      features: [],
      phases: [],
      marks: [],
      from: start,
      to: "2028-01-03",
    });
    const task = (id, owner, start) => ({
      id,
      name: id,
      owner,
      start,
      days: 1,
      rate: 1,
    });
    const front = project(
      "front",
      Array.from({ length: count * 2 }, (_, i) =>
        task("t" + i, i % 2 ? "p7" : "", ""),
      ),
    );
    const owners = ["p0", "p1", "p2", "p3", "p4"];
    const q = project(
      "q",
      owners.map((owner, i) => task("other" + i, owner, start)),
    );

    const fees = Array.from({ length: 20 }, (_, i) => {
      const owner = shared ? "p7" : "p6";
      return {
        id: "fee" + i,
        name: "支持" + i,
        owner,
        scope: "project",
        mode: "rate",
        rate: 0.01,
      };
    });
    q.overheads = fees;
    data.projects = [front, q];
    const before = structuredClone(data);
    const ctx = makeStudio(data, front, day);
    const ids = front.rootTasks.filter((t) => !t.owner).map((t) => t.id);
    const projected =
      studioScope(data, "front", owners[0]).projects.find((p) => p.id === "q")
        .overheads?.length ?? 0;
    const times = [];
    for (let i = 0; i < 4; i++) {
      const base = cpu();
      const results = owners.map((owner) => {
        const gen = preview({ ctx, ids, start, firstDay: start }, owner);
        let out = gen.next();
        while (!out.done) out = gen.next();
        return out.value.label;
      });
      const elapsed = cpu(base);
      if (i) times.push((elapsed.user + elapsed.system) / 1000);
      assert.deepEqual(
        results,
        owners.map(() => (count === 1 ? "预计 1/5 完成" : "预计 2/1 完成")),
      );
    }
    assert.deepEqual(data, before);
    report.push({
      count,
      shared,
      projected,
      medianMs: +times.sort((a, b) => a - b)[1].toFixed(1),
    });
  }
console.table(report);
