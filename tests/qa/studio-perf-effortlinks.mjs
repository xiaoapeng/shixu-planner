import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import {
  captureIntent,
  run,
  rebaseActions,
  replay,
} from "../../src/ui/studio/draft.ts";
const day = "2027-01-04",
  n = Number(process.env.STUDIO_EDIT_COUNT || 16);
const task = (id, owner, start) => ({
  id,
  name: id,
  owner,
  start,
  days: 0.01,
  rate: 1,
});
const project = {
  id: "p",
  name: "排期",
  from: day,
  to: "2027-12-31",
  features: [],
  marks: [],
  phases: [],
  rootTasks: [
    ...Array.from({ length: n }, (_, i) => task("a" + i, "u0", day)),
    task("b", "u1", ""),
  ],
};
project.studio = {
  order: project.rootTasks.map((t) => t.id),
  batches: [],
  fixed: [],
};
const outside = {
  ...project,
  id: "q",
  name: "外部",
  studio: undefined,
  rootTasks: Array.from({ length: 1500 }, (_, i) => task("q" + i, "u2", "")),
};
const data = validate({
  projects: [project, outside],
  calendar: {},
  people: ["u0", "u1", "u2"].map((id) => ({
    id,
    name: id,
    color: 0,
    windows: [],
    rate: 1,
    role: "研发",
  })),
});
const base = { pid: "p", data, day, revision: 2 };
const latest = structuredClone(base);
latest.revision++;
for (const t of latest.data.projects[0].rootTasks.slice(0, n)) t.days = 0.03;
const report = [];
let reads = 0;
for (const p of [base, latest])
  Object.defineProperty(p.data.projects[1].rootTasks[0], "predecessors", {
    get() {
      reads++;
      return undefined;
    },
  });
for (const between of [false, true]) {
  let current = data;
  const actions = [];
  function apply(input) {
    const p = current.projects[0];
    const command = captureIntent(input, p.studio, p);
    current = run(current, "p", day, command);
    actions.push(command);
  }
  const place = () => apply({ kind: "move", ids: ["b"], start: day });
  if (!between) place();
  for (const days of [0.02, 0.03]) {
    for (let i = 0; i < n; i++) apply({ kind: "effort", id: "a" + i, days });
    if (between && days === 0.02) place();
  }
  const commands = rebaseActions(base, {
    actions,
    project: current.projects[0],
  });
  const times = [];
  for (let i = 0; i < 4; i++) {
    reads = 0;
    const start = process.threadCpuUsage();
    const result = replay(latest, commands);
    const { user, system } = process.threadCpuUsage(start);
    if (i) times.push((user + system) / 1000);
    assert.deepEqual(result.project, current.projects[0]);
    assert.equal(result.actions.length, 1);
  }
  report.push({
    between,
    n,
    reads,
    cpuMs: +times.sort((a, b) => a - b)[1].toFixed(2),
  });
}
console.table(report);
