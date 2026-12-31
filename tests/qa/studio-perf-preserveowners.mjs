import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import { preservingCandidate } from "../../src/ui/studio/assignment.ts";
import { createStudioBoard } from "../../src/ui/studio/draft.ts";

const day = "2027-01-04";
const ids = Array.from({ length: 120 }, (_, i) => "t" + i);
const people = Array.from({ length: 150 }, (_, i) => ({
  id: "u" + i,
  name: "开发" + i,
  role: "研发",
  rate: 1,
  color: 0,
  windows: [],
}));
const cpu = process.threadCpuUsage ?? process.cpuUsage;
for (const owners of [12, 120]) {
  const data = validate({
    calendar: {},
    people,
    projects: [
      {
        id: "p",
        name: "保期核对",
        from: day,
        to: "2027-12-31",
        features: [],
        marks: [],
        phases: [],
        rootTasks: Array.from({ length: 1000 }, (_, i) => ({
          id: "t" + i,
          name: "任务" + i,
          days: 0.1,
          rate: 0.1,
          start: i < ids.length ? day : "",
          owner: i < ids.length ? "u" + (i % owners) : "",
        })),
      },
    ],
  });
  const [p] = data.projects;
  const ctx = createStudioBoard(data, p, day)(p);
  const ticks = [];
  for (let i = 0; i < 4; i++) {
    const estimates = new Map();
    const start = cpu();
    const keep = preservingCandidate(
      { ctx, ids, firstDay: day, start: day },
      estimates,
    );
    const candidates = data.people.filter(keep);
    const { user, system } = cpu(start);
    assert.equal(
      candidates.length,
      0,
      "120项同日共12人日，任何一人都不能单独接下并保期",
    );
    if (i) ticks.push((user + system) / 1000);
    if (i === 3)
      console.log({
        owners,
        previews: estimates.size,
        filterCpuMs: ticks.sort((a, b) => a - b)[1],
      });
  }
}
