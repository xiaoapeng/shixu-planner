import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { reviewProject } from "../../src/domain/retrospective.ts";
import { validate } from "../../src/server/validate.ts";
const cpu = () => {
  const t = process.cpuUsage();
  return (t.user + t.system) / 1000;
};
for (const years of [0, 3]) {
  const d = sample(),
    [p] = d.projects;
  d.projects = [p];
  d.calendar = {};
  for (
    let t = Date.UTC(2027, 0, 1);
    t < Date.UTC(2027 + years, 0, 1);
    t += 86400000
  ) {
    const dt = new Date(t);
    d.calendar[dt.toISOString().slice(0, 10)] = ![0, 6].includes(
      dt.getUTCDay(),
    );
  }
  const jobs = (year) =>
    Array.from({ length: 900 }, (_, i) => ({
      id: "t" + i,
      name: "任务" + i,
      owner: d.people[i % 3].id,
      start: year + "-01-0" + (4 + Math.floor(i / 300)),
      days: 0.01,
      rate: 0.01,
    }));
  Object.assign(p, {
    from: "2027-01-01",
    to: "2029-12-31",
    phases: [],
    marks: [],
    features: [],
    rootTasks: jobs(2027),
  });
  const old = validate(d);
  p.rootTasks = jobs(2029);
  const now = validate(d);
  const run = () => reviewProject(now, p.id, [], old);
  const samples = [];
  for (let i = 0; i < 4; i++) {
    const start = cpu(),
      r = run();
    if (i) samples.push(cpu() - start);
    assert.deepEqual(
      r.rows.map((x) => x.delivery.delta),
      Array(900).fill(523),
    );
  }
  let reads = 0;
  const day = "2028-05-04",
    value = old.calendar[day];
  if (years)
    Object.defineProperty(old.calendar, day, {
      enumerable: true,
      get() {
        reads++;
        return value;
      },
    });
  const r = run();
  assert.equal(r.rows.length, 900);
  console.log({ years, reads, median: samples.sort((a, b) => a - b)[1] });
  if (years) assert.ok(reads < 900, "避免逐项重读同一日历区间");
}
