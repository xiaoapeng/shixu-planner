import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import { createPreviewSession } from "../../src/ui/studio/previewSession.ts";
import { projectSignature } from "../../src/ui/studio/draft.ts";
// node --expose-gc tests/qa/studio-perf-signatureheap.mjs
assert.ok(global.gc, "请用 node --expose-gc 运行");
const from = "2027-01-04";
const data = validate({
  calendar: {},
  people: [
    { id: "dev", name: "开发", color: 0, role: "研发", rate: 1, windows: [] },
  ],
  projects: [
    {
      id: "p",
      name: "撤销工作量",
      from,
      to: "2027-12-31",
      features: [],
      marks: [],
      phases: [],
      rootTasks: Array.from({ length: 600 }, (_, i) => ({
        id: "t" + i,
        name: "任务" + i,
        owner: "",
        start: "",
        days: i ? 2.5 : 1,
        rate: 1,
        ...(i && { profile: Array(250).fill(0.01) }),
      })),
    },
  ],
});
const project = data.projects[0];
const measure = () => {
  global.gc();
  global.gc();
  return process.memoryUsage().heapUsed;
};
for (const cached of [false, true]) {
  const session = createPreviewSession(data, project, from);
  const signature = cached ? session.signature : projectSignature;
  const past = [];
  let p = project;
  session.board(p);
  const baseline = measure();
  for (let i = 1; i <= 30; i++) {
    const next = session.resolve(session.board(p), {
      kind: "effort",
      id: "t0",
      days: (100 + i) / 100,
    });
    assert.notEqual(signature(next), signature(p));
    past.push(p);
    p = next;
  }
  const full = measure();
  for (const [i, v] of past.entries())
    assert.equal(v.rootTasks[0].days, (100 + i) / 100);
  assert.equal(session.board(p).project.rootTasks[0].days, 1.3);
  past.length = 0;
  const cleared = measure();
  assert.equal(session.board(p).project.rootTasks[0].days, 1.3);
  console.log({
    cached,
    historyMB: (full - baseline) / 1e6,
    clearedMB: (cleared - baseline) / 1e6,
  });
}
