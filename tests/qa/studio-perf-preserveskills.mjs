import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import { preservingCandidate, preview } from "../../src/ui/studio/assignment.ts";
import { createStudioBoard } from "../../src/ui/studio/draft.ts";

// Run with Node 24+. Only the unrelated skill varies. The first five rows
// already have completed estimates when the background filter starts.
const day = "2027-01-04";
const required = { name: "开发", level: 2 };
const project = {
  id: "p",
  name: "保期对照",
  from: day,
  to: "2027-12-31",
  features: [],
  marks: [],
  phases: [],
  rootTasks: Array.from({ length: 1000 }, (_, i) => ({
    id: "t" + i,
    name: "任务" + i,
    days: 1,
    rate: 1,
    start: i ? "" : day,
    owner: i ? "" : "u0",
    ...(!i && { skills: [required] }),
  })),
};
const cpu = process.threadCpuUsage ?? process.cpuUsage;
const report = [];
for (const distinct of [false, true]) {
  const data = validate({
    projects: [project],
    calendar: {},
    people: Array.from({ length: 120 }, (_, i) => ({
      id: "u" + i,
      name: "成员" + i,
      role: "研发",
      color: 0,
      rate: 1,
      windows: [],
      skills: [required, { name: "测试" + (distinct ? i : 0), level: 3 }],
    })),
  });
  const [p] = data.projects;
  const ctx = createStudioBoard(data, p, day)(p);
  const selection = { ctx, ids: ["t0"], firstDay: day, start: day };
  const expected = data.people.slice(1).map((p) => p.id);
  const times = [];
  let previews;
  for (let round = 0; round < 4; round++) {
    const estimates = new Map();
    for (const { id } of data.people.slice(0, 5))
      estimates.set(id, preview(selection, id).next().value);
    const start = cpu();
    const check = preservingCandidate(selection, estimates);
    const matches = data.people.filter(check).map((p) => p.id);
    const { user, system } = cpu(start);
    if (round) times.push((user + system) / 1000);
    assert.deepEqual(matches, expected);
    // Each completed individual preview contributes one entry, including
    // the five preloaded rows. Shared skill checks add no individual rows.
    previews = estimates.size;
  }
  report.push({
    extraSkill: distinct ? "各异" : "相同",
    people: data.people.length,
    eligible: expected.length,
    previews,
    filterCpuMs: +times.sort((a, b) => a - b)[1].toFixed(2),
  });
}
console.table(report);
