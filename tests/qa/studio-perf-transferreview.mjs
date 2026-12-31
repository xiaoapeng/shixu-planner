import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import {
  replay,
  rebaseActions,
  projectSignature,
} from "../../src/ui/studio/draft.ts";
const n = Number(process.env.STUDIO_TRANSFER_COUNT || 64);
assert.ok(Number.isInteger(n) && n > 0 && n < 250);
const day = "2027-01-01";
const task = (id) => ({ id, name: id, owner: "", start: "", rate: 1, days: 1 });
const order = Array.from({ length: 2 * n + 2 }, (_, i) => "t" + i);
const project = {
  id: "p",
  name: "分人",
  from: day,
  to: "2027-12-31",
  features: [],
  marks: [],
  phases: [],
  rootTasks: order.map(task),
  studio: { order, batches: [], fixed: [] },
};
const base = {
  pid: "p",
  revision: 2,
  day,
  data: validate({
    calendar: {},
    people: sample().people,
    projects: [project],
  }),
};
const report = [];
const estimates = process.env.STUDIO_TRANSFER_ESTIMATES === "1";
if (estimates) assert.ok(n <= 166);
const stride = Number(
  process.env.STUDIO_TRANSFER_STRIDE ??
    (process.env.STUDIO_TRANSFER_PARTIAL === "1" ? 16 : 0),
);
const outsideCount = Number(process.env.STUDIO_TRANSFER_OUTSIDE || 1500);
assert.ok(Number.isInteger(stride) && stride >= 0);
assert.ok(Number.isInteger(outsideCount) && outsideCount > 0);
for (const owners of [["p2"], ["p0", "p2"]]) {
  const actions = owners.flatMap((owner) =>
    order.slice(0, n).map((id) => ({ kind: "assign", ids: [id], owner })),
  );
  if (estimates)
    actions.push(
      ...order.slice(0, n).map((id) => ({ kind: "effort", id, days: 2 })),
    );
  actions.push({ kind: "priority", id: order.at(-2), target: order.at(-1) });
  const local = replay(base, actions, true);
  const review = rebaseActions(base, local);
  const peer = structuredClone(base);
  peer.revision++;
  peer.data.projects[0].rootTasks = structuredClone(local.project.rootTasks);
  // Leave every nth task for local replay. Each actual edit has to
  // invalidate any cached layout before its later reassignment is checked.
  const remaining = stride
    ? order.slice(0, n).filter((_, i) => i % stride === 0)
    : [];
  for (const id of remaining)
    peer.data.projects[0].rootTasks[order.indexOf(id)].owner = "";
  const outside = {
    ...project,
    id: "q",
    name: "外部",
    rootTasks: Array.from({ length: outsideCount }, (_, i) => task("q" + i)),
  };
  delete outside.studio;
  peer.data.projects.push(outside);
  peer.data = validate(peer.data);
  let reads = 0;
  Object.defineProperty(peer.data.projects[1].rootTasks[0], "predecessors", {
    get() {
      reads++;
      return undefined;
    },
  });
  const times = [];
  for (let i = 0; i < 4; i++) {
    reads = 0;
    const start = process.threadCpuUsage();
    const out = replay(peer, review);
    const { user, system } = process.threadCpuUsage(start);
    if (i) times.push((user + system) / 1000);
    assert.equal(
      projectSignature(out.project),
      projectSignature(local.project),
    );
    assert.deepEqual(
      out.actions.map((a) => a.kind),
      [...owners.flatMap(() => remaining.map(() => "assign")), "priority"],
    );
  }
  if (estimates) {
    const locked = structuredClone(peer);
    locked.data.projects[0].rootTasks[n - 1].locked = true;
    assert.throws(() => replay(locked, review), /已锁定/);
  }
  report.push({
    n,
    outsideCount,
    steps: actions.length,
    pending: remaining.length,
    reads,
    cpuMs: +times.sort((a, b) => a - b)[1].toFixed(2),
  });
}
console.table(report);
