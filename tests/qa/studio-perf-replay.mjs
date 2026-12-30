import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  captureIntent,
  run,
  rebaseActions,
  replay,
  projectSignature,
} from "../../src/ui/studio/draft.ts";
import { remember, readDraft } from "../../src/ui/studio/storage.ts";
const cache = new Map();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: {
    getItem: (key) => cache.get(key) ?? null,
    setItem: (key, value) => cache.set(key, value),
    removeItem: (key) => cache.delete(key),
  },
});
const n = Number(process.env.STUDIO_ROWS || 500);
const steps = Number(process.env.STUDIO_STEPS || 500);
assert.ok(n >= 6 && n <= 500 && steps >= 3 && steps <= 500);
const day = (i) => "2027-01-" + String(i).padStart(2, "0");
for (const scenario of ["plain", "cancel", "large"]) {
  const large = scenario === "large",
    cancel = scenario === "cancel";
  const data = sample(),
    p = data.projects[0];
  data.calendar = {};
  data.projects = [p];
  const ids = Array.from({ length: n }, (_, i) => "t" + i);
  Object.assign(p, {
    from: day(1),
    to: "2027-12-31",
    features: [],
    marks: [],
    phases: [],
    rootTasks: ids.map((id, i) => ({
      id,
      name: "执行" + i,
      owner: large ? "p2" : i < 6 ? "p" + Math.floor(i / 3) : "",
      start: large
        ? day(4 + Math.floor(i / 100))
        : i < 6
          ? day(4 + (i % 3))
          : "",
      rate: large ? 0.01 : 1,
      days: large ? 0.01 : 1,
    })),
    studio: {
      order: ids,
      batches: large ? [ids] : [ids.slice(0, 3), ids.slice(3, 6)],
      fixed: [],
    },
  });
  const base = { data, pid: p.id, day: "2026-12-30", revision: 3 },
    latest = structuredClone(base);
  latest.revision++;
  latest.data.projects[0].name = "外端改名";
  const actions = [];
  let next = data;
  for (let i = 0; i < steps; i++) {
    const project = next.projects[0],
      layout = project.studio;
    const second = cancel && i >= steps - 2;
    const start = day(second ? (i === steps - 2 ? 12 : 4) : 5 + (i % 4));
    const cmd = captureIntent(
      { kind: "move", ids: layout.batches[Number(second)], start },
      layout,
      project,
    );
    next = run(next, p.id, base.day, cmd);
    actions.push(cmd);
  }
  assert.ok(remember("s", base, actions));
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    const draft = readDraft("s", base);
    const t1 = performance.now();
    const remaining = rebaseActions(base, draft);
    const t2 = performance.now();
    const past = [];
    const result = replay(latest, remaining, false, past);
    const t3 = performance.now();
    assert.equal(draft.actions.length, steps);
    assert.equal(remaining.length, cancel ? steps - 2 : steps);
    assert.equal(past.length, Math.min(30, remaining.length));
    assert.equal(
      projectSignature({ ...result.project, name: p.name }),
      projectSignature(next.projects[0]),
    );
    assert.equal(result.project.name, "外端改名");
    runs.push([t1 - t0, t2 - t1, t3 - t2, t3 - t1]);
  }
  const median = (i) =>
    Math.round(runs.map((r) => r[i]).sort((a, b) => a - b)[1]);
  console.log({
    scenario,
    n,
    steps,
    bytes: Buffer.byteLength(cache.get("s")),
    restoreMs: median(0),
    filterMs: median(1),
    replayMs: median(2),
    rebaseMs: median(3),
  });
}
