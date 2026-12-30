import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  createStudioBoard,
  makeStudio,
  run,
  replace,
} from "../../src/ui/studio/draft.ts";
import { studioRemaining } from "../../src/domain/studioCapacity.ts";
const start = "2027-01-04",
  day = "2026-12-30";
const timer = process.threadCpuUsage ?? process.cpuUsage;
const task = (id, owner, date = "", days = 1) => ({
  id,
  name: id,
  owner,
  start: date,
  days,
  rate: 1,
});
const project = (id, rootTasks) => ({
  id,
  name: id,
  rootTasks,
  features: [],
  marks: [],
  phases: [],
  from: start,
  to: "2028-12-31",
});
function cost(action) {
  const begin = timer();
  const value = action();
  const cpu = timer(begin);
  return [value, (cpu.user + cpu.system) / 1000];
}
function median(values) {
  return +values
    .sort((a, b) => a - b)
    [Math.floor(values.length / 2)].toFixed(2);
}
const reports = [];
for (const count of [0, 10]) {
  const data = sample();
  data.calendar = {};
  const p = project(
    "front",
    Array.from({ length: 200 }, (_, i) => task("t" + i, i % 2 ? "p6" : "p0")),
  );
  const ids = p.rootTasks.map((t) => t.id);
  p.studio = {
    order: ids,
    batches: ids.filter((_, i) => !(i % 2)).map((id) => [id]),
    fixed: [],
  };
  data.projects = [p];
  for (let i = 0; i < 100; i++)
    data.people.push({ ...data.people[0], id: "member" + i, name: "成员" + i });
  for (let k = 0; k < count; k++)
    data.projects.push(
      project(
        "external" + k,
        Array.from({ length: 250 }, (_, i) => {
          const j = k * 250 + i;
          const date = new Date(Date.UTC(2027, 0, 4 + 14 * Math.floor(j / 100)))
            .toISOString()
            .slice(0, 10);
          return task("externalTask" + j, "member" + (j % 100), date, 10);
        }),
      ),
    );
  const next = run(data, p.id, day, {
    kind: "priority",
    id: "t2",
    target: "t4",
  }).projects[0];
  const before = structuredClone(data);
  const [board, setup] = cost(() => createStudioBoard(data, p, day));
  const samples = [];
  for (let round = 0; round < 7; round++) {
    const current = round % 2 ? next : p;
    const [full, msFull] = cost(() =>
      makeStudio(replace(data, current), current, day),
    );
    const [view, msView] = cost(() => board(current));
    const [model, msCandidates] = cost(() => view.candidateModel());
    assert.equal(view.candidateModel(), model);
    assert.deepEqual(view.issues, full.issues);
    assert.deepEqual(view.dates, full.dates);
    assert.deepEqual(view.layout, full.layout);
    for (const person of ["p0", "p6", "member0", "member99"])
      assert.equal(
        studioRemaining(model, person, start, data.calendar),
        studioRemaining(full.model, person, start, data.calendar),
      );
    if (round >= 2) samples.push([msFull, msView, msCandidates]);
  }
  assert.deepEqual(data, before);
  const [fullMs, boardMs, candidatesMs] = [0, 1, 2].map((i) =>
    median(samples.map((row) => row[i])),
  );
  reports.push({
    external: count * 250,
    setupMs: +setup.toFixed(2),
    fullMs,
    boardMs,
    candidatesMs,
  });
}
console.table(reports);
