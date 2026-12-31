import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { validate } from "../../src/server/validate.ts";
import {
  replay,
  replayWithSteps,
  run,
  captureIntent,
} from "../../src/ui/studio/draft.ts";
import { assignmentHistory } from "../../src/ui/studio/assignment.ts";
import { readDraft, remember } from "../../src/ui/studio/storage.ts";
// Node 24+ CPU-only test. Timing is descriptive, the restored inputs are assertions.
const tail = process.env.STUDIO_UNDO_TAIL === "1";
const store = new Map();
Object.defineProperty(globalThis, "sessionStorage", {
  value: {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  },
});
const cpu = () => {
  let { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};
function median(fn, n = 3) {
  const samples = [];
  for (let k = 0; k < n; k++) {
    const t = cpu();
    fn();
    samples.push(cpu() - t);
  }
  return +samples.sort((a, b) => a - b)[n >> 1].toFixed(3);
}
function fixture(n, k) {
  const raw = sample(),
    p = raw.projects[0],
    ids = Array.from({ length: n }, (_, i) => "t" + i);
  raw.projects = [p];
  raw.calendar = {};
  Object.assign(p, {
    from: "2027-01-01",
    to: "2027-03-31",
    features: [],
    marks: [],
    phases: [],
    rootTasks: ids.map((id, i) => ({
      id,
      name: "执行" + i,
      owner: i < k ? "p2" : "p1",
      start: i < k ? "2027-01-28" : "",
      days: 0.01,
      rate: 0.01,
    })),
    studio: {
      order: ids,
      batches: [ids.slice(0, k), ...ids.slice(k).map((id) => [id])],
      fixed: [],
    },
  });
  return { data: validate(raw), pid: p.id, day: "2026-12-30", revision: 3 };
}
function history(total = 2500, n = 31) {
  const base = fixture(total, 1),
    p = base.data.projects[0],
    commands = [];
  let data = base.data;
  for (let i = 0; i < n; i++) {
    const current = data.projects[0];
    const cmd = captureIntent(
      { kind: "move", ids: ["t0"], start: i % 2 ? "2027-02-01" : "2027-01-29" },
      current.studio,
      current,
    );
    commands.push(cmd);
    data = run(data, base.pid, base.day, cmd);
  }
  const original = [],
    rebuilt = [];
  replay(base, commands, true, original);
  const { steps, draft } = replayWithSteps(base, commands, false, rebuilt);
  assert.equal(rebuilt.length, 30);
  const origin = { month: "2027-01" };
  for (const count of [0, 1, 100]) {
    const starts = count
      ? new Map(
          p.studio.order
            .slice(tail ? total - count : 1, tail ? total : 1 + count)
            .map((id) => [id, "2027-02-02"]),
        )
      : undefined;
    const old = original.map((s) => ({ ...s, starts }));
    const regenerate = () =>
      assignmentHistory(old, rebuilt, steps, draft.actions);
    const out = regenerate();
    assert.equal(out.length, 30);
    assert.equal(out.at(-1).starts?.size ?? 0, count);
    const t = median(regenerate, 5);
    const save = () =>
      remember(
        "x",
        base,
        commands,
        [],
        0,
        { navigation: origin, starts, past: out },
        {},
      );
    assert.ok(save());
    const next = readDraft("x", base, {});
    assert.equal(next.past.length, 30);
    assert.deepEqual(next.past.at(-1).starts, starts);
    let scans = 0,
      reads = 0;
    function countRefs(rows) {
      return rows.map((s) => ({
        ...s,
        project: {
          ...s.project,
          rootTasks: new Proxy(s.project.rootTasks, {
            get(a, k) {
              if (k === Symbol.iterator) scans++;
              return a[k];
            },
          }),
          studio: {
            ...s.project.studio,
            batches: new Proxy(s.project.studio.batches, {
              get(a, k) {
                if (typeof k === "string" && /^\d+$/.test(k)) reads++;
                return a[k];
              },
            }),
          },
        },
      }));
    }
    assignmentHistory(countRefs(old), countRefs(rebuilt), steps, draft.actions);
    console.log(
      JSON.stringify({
        total,
        n,
        count,
        tail,
        historyMs: t,
        saveMs: median(save),
        scans,
        reads,
      }),
    );
  }
}
for (const n of [30, 31]) history(2500, n);
