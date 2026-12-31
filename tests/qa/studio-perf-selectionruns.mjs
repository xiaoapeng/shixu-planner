import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import { preview } from "../../src/ui/studio/assignment.ts";
import { createStudioBoard } from "../../src/ui/studio/draft.ts";

const day = "2027-01-04";
const project = {
  id: "p",
  name: "分段试排对照",
  from: day,
  to: "2027-12-31",
  features: [],
  marks: [],
  phases: [],
  rootTasks: Array.from({ length: 300 }, (_, i) => ({
    id: "t" + i,
    name: "任务" + i,
    days: 1,
    rate: 1,
    start: "",
    owner: "",
  })),
};
const cpu = process.threadCpuUsage ?? process.cpuUsage;
const data = validate({
  projects: [project],
  calendar: {},
  people: Array.from({ length: 5 }, (_, i) => ({
    id: "u" + i,
    name: "成员" + i,
    role: "研发",
    color: 0,
    rate: 1,
    windows: [],
    skills: [],
  })),
});
const [p] = data.projects;
const ctx = createStudioBoard(data, p, day)(p);
const reports = [];
for (const stride of [1, 2]) {
  const ids = Array.from({ length: 60 }, (_, i) => "t" + i * stride);
  const selection = { ctx, ids, firstDay: day, start: day };
  const samples = [];
  let label, yields;
  for (let round = 0; round < 4; round++) {
    yields = 0;
    const begin = cpu();
    for (const person of data.people) {
      const gen = preview(selection, person.id);
      let step = gen.next();
      while (!step.done) {
        yields++;
        step = gen.next();
      }
      assert.ok(step.value.starts, step.value.reason);
      label = step.value.label;
    }
    const { user, system } = cpu(begin);
    if (round) samples.push((user + system) / 1000);
  }
  reports.push({
    stride,
    yields,
    label,
    cpuMs: +samples.sort((a, b) => a - b)[1].toFixed(2),
  });
}
console.table(reports);
assert.equal(reports[0].label, reports[1].label);
