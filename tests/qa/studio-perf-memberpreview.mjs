import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { makeStudio } from "../../src/ui/studio/draft.ts";
import { preview } from "../../src/ui/studio/assignment.ts";
const date = "2027-01-04";
for (const size of [8, 250, 1000]) {
  const d = sample(),
    [p, q] = d.projects;
  d.projects = [p, q];
  d.calendar = {};
  d.people = Array.from({ length: size }, (_, i) => ({
    ...d.people[0],
    id: "p" + i,
    name: "成员  研发 " + i,
  }));
  for (const x of [p, q])
    Object.assign(x, {
      from: date,
      to: "2027-03-31",
      phases: [],
      marks: [],
      features: [],
      rootTasks: [],
    });
  p.rootTasks = Array.from({ length: 16 }, (_, i) => ({
    id: "t" + i,
    name: "任务" + i,
    days: 1,
    rate: 1,
    owner: "",
    start: "",
  }));
  q.rootTasks = d.people
    .slice(0, 5)
    .map((person, i) => ({
      ...p.rootTasks[i],
      id: "s" + i,
      owner: person.id,
      start: date,
    }));
  const data = validate(d),
    current = data.projects[0],
    ids = current.rootTasks.filter((_, i) => i % 2 === 0).map((t) => t.id);
  const last = data.people.at(-1);
  let reads = 0;
  data.people[size - 1] = {
    ...last,
    get name() {
      reads++;
      return last.name;
    },
  };
  const ctx = makeStudio(data, current, date);
  const times = [];
  let labels;
  for (let i = 0; i < 5; i++) {
    reads = 0;
    const start = process.threadCpuUsage();
    labels = data.people.slice(0, 5).map((person) => {
      const g = preview({ ctx, ids, start: date, firstDay: date }, person.id);
      let v = g.next();
      while (!v.done) v = g.next();
      return v.value.label;
    });
    const { user, system } = process.threadCpuUsage(start);
    times.push((user + system) / 1000);
    assert.equal(new Set(labels).size, 1);
    assert.match(labels[0], /预计.*1[\/月]14/);
  }
  console.log({
    size,
    reads,
    label: labels[0],
    ms: times.sort((a, b) => a - b)[2],
  });
}
