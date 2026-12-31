import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import { createStudioBoard } from "../../src/ui/studio/draft.ts";
const cpu = process.threadCpuUsage ?? process.cpuUsage;
const instant = () => {
  const t = cpu();
  return (t.user + t.system) / 1000;
};
for (const n of [1000, 2000, 4000]) {
  const tasks = Array.from({ length: n }, (_, i) => ({
    id: "x" + i,
    name: "来源" + i,
    owner: "",
    start: "2027-01-04",
    rate: 0.01,
    days: 0.01,
  }));
  const project = (id, rootTasks) => ({
    id,
    name: id,
    features: [],
    rootTasks,
    marks: [],
    phases: [],
    from: "2027-01-01",
    to: "2027-03-31",
  });
  for (const hit of [false, true]) {
    const data = validate({
      calendar: {},
      people: [],
      projects: [
        project("p", [
          {
            id: "a",
            name: "联调",
            owner: "",
            start: hit ? "2027-01-04" : "2027-01-05",
            rate: 1,
            days: 1,
            predecessors: tasks.map((t) => ({ id: t.id, lag: 0 })),
          },
        ]),
        project("q", tasks),
      ],
    });
    const p = data.projects[0],
      board = createStudioBoard(data, p, "2027-01-01");
    const samples = [];
    for (let i = 0; i < 4; i++) {
      const start = instant();
      const ctx = board(p);
      if (i) samples.push(instant() - start);
      assert.equal(ctx.edges.length, n);
      assert.equal(ctx.edges.filter((e) => e.bad).length, hit ? n : 0);
    }
    let reads = 0;
    for (const pred of p.rootTasks[0].predecessors) {
      const id = pred.id;
      Object.defineProperty(pred, "id", {
        enumerable: true,
        get() {
          reads++;
          return id;
        },
      });
    }
    const counted = board(p);
    assert.equal(counted.edges.filter((e) => e.bad).length, hit ? n : 0);
    console.log({
      n,
      hit,
      reads,
      ms: +samples.sort((a, b) => a - b)[1].toFixed(2),
    });
  }
}
