import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { replay, rebaseActions } from "../../src/ui/studio/draft.ts";
for (const n of [500, 2500, 5000]) {
  const data = sample(),
    p = data.projects[0];
  data.projects = [p];
  data.calendar = {};
  const ids = Array.from({ length: n }, (_, i) => "t" + i);
  Object.assign(p, {
    from: "2027-01-01",
    to: "2027-01-31",
    marks: [],
    features: [],
    phases: [],
    rootTasks: ids.map((id) => ({
      id,
      name: id,
      days: 1,
      rate: 1,
      start: "",
      owner: "",
    })),
    studio: { order: ids, batches: [], fixed: [] },
  });
  const base = { pid: p.id, data, day: "2026-12-30", revision: 2 };
  const local = replay(
    base,
    [{ kind: "priority", id: ids[0], target: ids[1] }],
    true,
  );
  const todo = rebaseActions(base, local);
  for (const reordered of [false, true]) {
    const latest = structuredClone(base);
    latest.revision++;
    const next = latest.data.projects[0];
    next.name = "另一端";
    if (reordered) next.studio.order.splice(-2, 2, ids[n - 1], ids[n - 2]);
    const expected = [...next.studio.order];
    expected.splice(0, 2, ids[1], ids[0]);
    const times = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      const result = replay(latest, todo);
      times.push(performance.now() - start);
      assert.deepEqual(result.project.studio.order, expected);
      assert.equal(result.project.name, next.name);
    }
    console.log({
      n,
      reordered,
      medianMs: +times.sort((a, b) => a - b)[2].toFixed(1),
    });
  }
}
