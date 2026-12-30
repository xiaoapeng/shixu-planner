import assert from "node:assert/strict";
import { overheadItem, overheadItems } from "../../src/domain/overhead.ts";
const reference = process.env.WB_REFERENCE_OVERHEAD
  ? (await import(process.env.WB_REFERENCE_OVERHEAD)).overheadItem
  : overheadItem;
const days = Array.from({ length: 12 }, (_, i) =>
  new Date(Date.UTC(2028, 1, 23 + i)).toISOString().slice(0, 10),
);
let count = 0,
  rows = 0;
for (let mask = 0; mask < 4096; mask++) {
  const calendar = Object.fromEntries(
    days.map((d, i) => [d, !!(mask & (1 << i))]),
  );
  const phases = [1, 3, 6, 8].map((i, j) => ({
    id: "s" + j,
    name: "阶段" + j,
    date: days[i],
    color: j,
  }));
  if (mask & 1) phases.reverse();
  const source = [
    { scope: "project", mode: "phases", rates: { s0: 0.21, s2: 0.97 } },
    { scope: "project", mode: "rate", rate: 0.11 },
    { scope: "project", mode: "fixed", days: 0.05 },
    { scope: "phase", mode: "fixed", days: 0.03, phaseId: "s2" },
    { scope: "phase", mode: "rate", rate: 0.99, phaseId: "s3" },
    { scope: "custom", mode: "fixed", days: 1.03, from: days[2], to: days[9] },
    { scope: "custom", mode: "rate", rate: 0.03, from: days[5], to: days[6] },
    {
      scope: "project",
      mode: "phases",
      rates: { s1: 0.72, s2: 0.43, s3: 0.01 },
    },
  ].map((o, i) => ({
    id: "o" + i,
    name: "投入",
    owner: i % 2 ? "p0" : "p2",
    ...o,
  }));
  const cut = mask % source.length;
  const overheads = source.slice(cut).concat(source.slice(0, cut));
  const project = {
    id: "q",
    name: "外部",
    from: days[0],
    to: days.at(-1),
    phases,
    marks: [],
    features: [],
    rootTasks: [],
    overheads,
  };
  const all = overheadItems(project, calendar);
  const subset = overheads.filter((o) => o.owner === "p2");
  assert.deepEqual(
    overheadItems(project, calendar, subset),
    all.filter((r) => r.task.owner === "p2"),
  );
  for (const [i, entry] of all.entries()) {
    assert.deepEqual(entry, reference(overheads[i], project, calendar));
    assert.equal(entry.overhead, overheads[i]);
    assert.deepEqual(
      entry.timeline.filter((s) => s.load > 0),
      entry.slots,
    );
    rows++;
  }
  assert.equal(new Set(all.map((r) => r.timeline)).size, all.length);
  count++;
}
console.log({ count, rows });
