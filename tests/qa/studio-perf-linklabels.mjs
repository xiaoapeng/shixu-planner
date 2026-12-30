import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { replay } from "../../src/ui/studio/draft.ts";
const ids = Array.from({ length: 1000 }, (_, i) => "t" + i);
for (const depth of [0, 12]) {
  const data = sample(),
    p = data.projects[0];
  data.calendar = {};
  data.projects = [p];
  const tasks = ids.map((id) => ({
    id,
    name: "评审",
    start: "",
    owner: "",
    days: 1,
    rate: 1,
  }));
  Object.assign(p, {
    from: "2027-01-01",
    to: "2027-03-01",
    marks: [],
    phases: [],
    rootTasks: depth ? [] : tasks,
    features: Array.from({ length: depth }, (_, i) => ({
      id: "f" + i,
      name: "模块",
      color: 0,
      ...(i ? { parentId: "f" + (i - 1) } : {}),
      tasks: i === depth - 1 ? tasks : [],
    })),
    studio: { order: ids, batches: [], fixed: [] },
  });
  const saved = validate(data);
  const rows = depth
    ? saved.projects[0].features.at(-1).tasks
    : saved.projects[0].rootTasks;
  let reads = 0;
  const last = rows.at(-1);
  rows[rows.length - 1] = {
    ...last,
    get name() {
      reads++;
      return last.name;
    },
  };
  const base = { data: saved, pid: p.id, day: "2027-01-01", revision: 3 };
  const commands = Array.from({ length: 15 }, (_, i) => ({
    kind: "link",
    id: ids[i * 2],
    target: ids[i * 2 + 1],
  }));
  const reference = replay(base, commands, true);
  for (const same of [true, false]) {
    const times = [];
    for (let round = 0; round < 3; round++) {
      reads = 0;
      const t = process.threadCpuUsage();
      const result = replay(base, commands, same);
      const { user, system } = process.threadCpuUsage(t);
      times.push((user + system) / 1000);
      assert.ok(!result.linkReview?.length);
      assert.deepEqual(result.project, reference.project);
    }
    console.log({ depth, same, reads, ms: times.sort((a, b) => a - b)[1] });
  }
  const backward = replay(
    base,
    [...commands, { kind: "link", id: "t31", target: "t30" }],
    false,
  );
  assert.equal(backward.linkReview.length, 2);
  assert.equal(new Set(backward.linkReview.map((v) => v.name)).size, 2);
  assert.ok(backward.linkReview.every((v) => v.step === 16));
}
