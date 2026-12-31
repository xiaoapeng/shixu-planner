import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import { replay, rebaseActions } from "../../src/ui/studio/draft.ts";
const n = Number(process.env.STUDIO_PAIR_COUNT || 40);
assert.ok(Number.isInteger(n) && n > 0 && n <= 166);
const task = (id) => ({
  id,
  name: id,
  owner: "p2",
  days: 1,
  rate: 1,
  start: "",
});
const pairs = Array.from({ length: n }, (_, i) => ["a" + i, "b" + i]);
const order = [...pairs.flat(), "u", "v", "w"];
const p = {
  id: "p",
  name: "计划",
  from: "2027-01-01",
  to: "2027-06-30",
  features: [],
  phases: [],
  marks: [],
  rootTasks: order.map(task),
  studio: { order, batches: [], fixed: [] },
};
const base = {
  pid: "p",
  day: p.from,
  revision: 2,
  data: validate({ calendar: {}, people: sample().people, projects: [p] }),
};
const lost = process.env.STUDIO_PAIR_LOST === "1";
const rows = [];
for (const round of [false, true]) {
  const actions = pairs.flatMap(([a, b]) => [
    ...(round ? [{ kind: "assign", ids: [a, b], owner: "p0" }] : []),
    { kind: "priority", id: a, target: b },
    ...(round ? [{ kind: "assign", ids: [b, a], owner: "p2" }] : []),
  ]);
  actions.push({ kind: "priority", id: "u", target: lost ? "w" : "v" });
  const local = replay(base, actions, true);

  for (const size of [1, 1500]) {
    const peer = structuredClone(base);
    peer.revision++;
    if (round && process.env.STUDIO_PAIR_SAVED === "1")
      peer.data.projects[0].studio.batches = structuredClone(pairs);
    peer.data.projects[0].studio.order.splice(-3, 3, "u", "w", "v");
    const q = {
      ...p,
      id: "q",
      name: "外项",
      rootTasks: Array.from({ length: size }, (_, i) => task("x" + i)),
    };
    delete q.studio;
    peer.data.projects.push(q);
    peer.data = validate(peer.data);
    let reads = 0;
    Object.defineProperty(peer.data.projects[1].rootTasks[0], "predecessors", {
      get() {
        reads++;
        return undefined;
      },
    });
    const origin = lost
      ? {
          ...base,
          data: {
            ...base.data,
            projects: [base.data.projects[0], peer.data.projects[1]],
          },
        }
      : base;
    const commands = rebaseActions(origin, local);
    const times = [];
    for (let i = 0; i < 4; i++) {
      reads = 0;
      const start = process.threadCpuUsage();
      let message;
      try {
        replay(peer, commands);
      } catch (e) {
        message = e.message;
      }
      const cpu = process.threadCpuUsage(start);
      if (i) times.push((cpu.user + cpu.system) / 1000);
      assert.ok(message.startsWith("第 " + actions.length + " 步未完成"));
      assert.match(message, /优先级调整相互冲突/);
      assert.ok(message.includes(lost ? "「u」与「v」" : "「u」与「w」"));
    }
    rows.push({
      round,
      n,
      size,
      actions: actions.length,
      reads,
      ms: times.sort((a, b) => a - b)[1].toFixed(1),
    });
  }
}
console.table(rows);
