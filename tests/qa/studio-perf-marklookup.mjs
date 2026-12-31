import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import { createStudioBoard } from "../../src/ui/studio/draft.ts";
const cpu = process.threadCpuUsage ?? process.cpuUsage;
const instant = () => {
  const t = cpu();
  return (t.user + t.system) / 1000;
};
for (const n of [3, 200, 1000, 3000]) {
  const tasks = Array.from({ length: 3000 }, (_, i) => ({
    id: "t" + i,
    name: "工作" + i,
    owner: "",
    start: "",
    rate: 1,
    days: 1,
    milestoneId: "m0",
  }));
  const marks = Array.from({ length: n }, (_, i) => ({
    id: "m" + i,
    name: "节点" + i,
    date: "2027-02-05",
    color: i % 4,
  }));
  const features = [
    { id: "groupA", name: "阶段", tasks: [], color: 0, milestoneId: "m2" },
    {
      id: "groupB",
      name: "功能",
      parentId: "groupA",
      tasks,
      color: 1,
      milestoneId: "m1",
    },
  ];
  const data = validate({
    calendar: {},
    people: [],
    projects: [
      {
        id: "p",
        name: "项目",
        features,
        rootTasks: [],
        marks,
        phases: [],
        from: "2027-01-01",
        to: "2027-03-31",
      },
    ],
  });
  const p = data.projects[0],
    board = createStudioBoard(data, p, "2027-01-01");
  const samples = [];
  for (let i = 0; i < 4; i++) {
    const start = instant();
    const ctx = board(p);
    if (i) samples.push(instant() - start);
    assert.deepEqual(
      ctx.risks.get("t0").marks.map((m) => m.id),
      ["m0", "m1", "m2"],
    );
  }
  let reads = 0;
  const last = p.marks.at(-1),
    id = last.id;
  Object.defineProperty(last, "id", {
    enumerable: true,
    get() {
      reads++;
      return id;
    },
  });
  const counted = board(p);
  for (const t of tasks)
    assert.deepEqual(
      counted.risks.get(t.id).marks.map((m) => m.id),
      ["m0", "m1", "m2"],
    );
  console.log({ n, reads, ms: +samples.sort((a, b) => a - b)[1].toFixed(2) });
}
