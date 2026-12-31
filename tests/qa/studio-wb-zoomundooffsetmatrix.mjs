import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  captureIntent,
  recordResult,
  run,
  projectSignature,
} from "../../src/ui/studio/draft.ts";
import { readDraft, remember } from "../../src/ui/studio/storage.ts";
const store = new Map();
Object.defineProperty(globalThis, "sessionStorage", {
  value: {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  },
  configurable: true,
});
const data = sample(),
  p = data.projects[0];
data.projects = [p];
data.calendar = {};
Object.assign(p, {
  from: "2027-01-04",
  to: "2027-03-31",
  features: [],
  marks: [],
  phases: [],
  rootTasks: [..."abcd"].map((id) => ({
    id,
    name: id,
    owner: "",
    days: 1,
    rate: 1,
    start: "",
  })),
  studio: { order: [..."abcd"], batches: [], fixed: [] },
});
const base = { pid: p.id, data, revision: 2, day: "2026-12-30" };
const navigation = { month: "2027-01" },
  origin = { month: "2027-02" };
const value = (n) => ["", "2027-02-15", "2027-02-16"][n % 3];
const starts = (n) => (n ? new Map([["a", value(n)]]) : undefined);
const windows = (n) => (n ? new Map([["a", origin]]) : undefined);
let plan = data;
const actions = [],
  projects = [p];
for (let i = 0; i < 501; i++) {
  const project = plan.projects[0];
  const c = captureIntent(
    i
      ? { kind: "priority", id: "c", target: "d" }
      : { kind: "assign", ids: ["a"], owner: "p0" },
    project.studio,
    project,
  );
  plan = run(plan, p.id, base.day, c);
  actions.push(recordResult(c, plan.projects[0]));
  projects.push(plan.projects[0]);
}
let cases = 0;
for (const n of [1, 2, 29, 30, 31, 32, 499, 500, 501])
  for (const offset of [0, 2, 501])
    for (const count of new Set([
      0,
      1,
      Math.min(n, 15),
      Math.min(n, 29),
      Math.min(n, 30),
    ])) {
      const commands = actions.slice(0, n),
        log = {},
        attempts = [];
      const past = Array.from({ length: count }, (_, i) => {
        const step = n - count + i;
        return {
          stepOffset: offset,
          actions: actions.slice(0, step),
          starts: starts(step),
          startMonths: windows(step),
        };
      });
      const hints = {
        navigation,
        starts: starts(n),
        startMonths: windows(n),
        past,
      };
      const ok = remember(
        "draft",
        base,
        commands,
        attempts,
        offset,
        hints,
        log,
      );
      assert.equal(ok, n <= 500);
      if (!ok) {
        assert.equal(store.size, 0);
        continue;
      }
      const main = store.get("draft");
      const typed = new Map([["a", value(n + 1)]]);
      assert.ok(
        remember(
          "draft",
          base,
          commands,
          attempts,
          offset,
          { ...hints, starts: typed },
          log,
          true,
        ),
      );
      assert.equal(store.get("draft"), main);
      const restored = readDraft("draft", base);
      assert.equal(restored.past.length, count);
      assert.equal(restored.stepOffset ?? 0, offset);
      assert.equal(restored.starts.get("a"), value(n + 1));
      assert.equal(restored.startMonths.get("a").month, origin.month);
      assert.equal(
        projectSignature(restored.project),
        projectSignature(projects[n]),
      );
      for (const [i, snapshot] of restored.past.entries()) {
        const step = n - count + i;
        assert.equal(snapshot.actions.length, step);
        assert.equal(snapshot.starts?.get("a"), step ? value(step) : undefined);
        assert.equal(
          snapshot.startMonths?.get("a")?.month,
          step ? origin.month : undefined,
        );
      }
      cases++;
    }
console.log({ cases });
