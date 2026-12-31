import { sample } from "../../src/domain/sample.ts";
import { protectionError } from "../../src/domain/protection.ts";
import assert from "node:assert/strict";
// One rename with both protection checks as in App.change. A holiday is the blocked control.
// Count calendar lookups separately from CPU samples. Durations are diagnostic only.
for (const n of [1000, 3000]) {
  const d = sample(),
    p = d.projects[0];
  d.projects = [p];
  d.calendar = {};
  p.from = "2027-01-01";
  p.to = "2027-03-31";
  p.phases = [];
  p.features = [];
  p.overheads = [];
  p.marks = [];
  p.freezeUntil = "2027-01-29";
  p.rootTasks = Array.from({ length: n }, (_, i) => ({
    id: "t" + i,
    name: "研发",
    owner: d.people[i % d.people.length].id,
    rate: 0.5,
    days: 10,
    start: "2027-01-04",
  }));
  const base = structuredClone(d),
    blocked = structuredClone(d);
  base.projects[0].name = "版本变更";
  blocked.calendar["2027-01-05"] = false;

  for (const mode of ["valid", "blocked"]) {
    const target = mode === "valid" ? base : blocked;
    let reads = 0;
    const track = (c) =>
      new Proxy(c, {
        get(t, k) {
          if (typeof k === "string" && k.startsWith("2027-")) reads++;
          return Reflect.get(t, k);
        },
        has(t, k) {
          reads++;
          return Reflect.has(t, k);
        },
      });
    const first = { ...d, calendar: track(d.calendar) },
      last = { ...target, calendar: track(target.calendar) };
    const check = (a, b) => {
      assert.equal(Boolean(protectionError(a, b)), mode === "blocked");
      if (mode === "valid") assert.equal(protectionError(b, a), undefined);
    };
    check(first, last);
    const cpu = [];
    for (let i = 0; i < 3; i++) {
      const start = process.cpuUsage();
      check(d, target);
      const diff = process.cpuUsage(start);
      cpu.push(Math.round((diff.user + diff.system) / 1000));
    }
    console.log({ n, mode, reads, cpu });
  }
}
