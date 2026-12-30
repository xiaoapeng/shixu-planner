import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import {
  studioChanges,
  changedBatchPeers,
} from "../../src/domain/versionTree.ts";
for (const n of [300, 1000, 2000, 4000]) {
  const data = sample(),
    p = data.projects[0];
  data.projects = [p];
  data.calendar = {};
  p.features = [];
  p.marks = [];
  p.phases = [];
  const ids = Array.from({ length: n }, (_, i) => "id" + i);
  p.rootTasks = ids.map((id) => ({
    id,
    name: id,
    owner: "p2",
    start: "",
    days: 1,
    rate: 1,
  }));
  p.studio = { order: ids, batches: [ids], fixed: [] };
  const before = validate(data);
  const edited = structuredClone(before);
  edited.projects[0].studio.batches[0].pop();
  const after = validate(edited, before);
  const changes = studioChanges(before, after);
  assert.equal(changes.size, n);
  function read(shared, rows = changes) {
    const cached = new Map();
    let total = 0;
    for (const [
      id,
      {
        batch: [from, to],
      },
    ] of rows) {
      if (!to) continue;
      // For a retained member, the set differences exclude that member on both sides.
      // Unbatched rows have a different exclusion and must stay independent.
      let related = shared && cached.get(from);
      if (shared && !related) {
        related = new Map();
        cached.set(from, related);
      }
      let list = shared && related.get(to);
      if (!list) {
        list = [
          ...changedBatchPeers(id, from, to, 4),
          ...changedBatchPeers(id, to, from, 4),
        ];
        if (shared) related.set(to, list);
      }
      if (list.length === 1 && list[0] === ids.at(-1)) total++;
    }
    assert.equal(total, n - 1);
  }
  function median(shared) {
    read(shared);
    const results = [];
    for (let i = 0; i < 3; i++) {
      const cold = studioChanges(before, after);
      const start = process.threadCpuUsage();
      read(shared, cold);
      const { user, system } = process.threadCpuUsage(start);
      results.push((user + system) / 1000);
    }
    return results.sort((a, b) => a - b)[1];
  }
  console.log({ n, perRowMs: median(false), samePairMs: median(true) });
}
