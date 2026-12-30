import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  captureIntent,
  run,
  replayWithSteps,
  rebaseActions,
} from "../../src/ui/studio/draft.ts";
import { normalizeStudio } from "../../src/domain/studioOrder.ts";
const failed = [];
const mon = "2027-01-04",
  tue = "2027-01-05";
for (const layout of [true, false])
  for (const count of [1, 29, 30, 31])
    for (const off of [false, true]) {
      const data = sample(),
        p = data.projects[0];
      data.projects = [p];
      data.calendar = {};
      p.from = mon;
      p.to = "2027-03-31";
      p.features = [];
      p.phases = [];
      p.marks = [];
      const task = (id, owner = "p2", start = mon) => ({
        id,
        name: id,
        owner,
        start,
        days: 0.01,
        rate: 0.01,
      });
      p.rootTasks = [
        task("c", "p0", ""),
        ...Array.from({ length: count }, (_, i) => task("a" + i)),
      ];
      if (layout)
        p.studio = {
          order: p.rootTasks.map((t) => t.id),
          fixed: [],
          batches: [],
        };
      else delete p.studio;
      data.projects.push({
        ...p,
        id: "q",
        name: "外部",
        studio: undefined,
        rootTasks: [{ ...task("ext", "p2", tue), days: 0.45, rate: 0.45 }],
      });
      const base = { pid: p.id, day: "2026-12-30", revision: 2, data };
      let current = data;
      const actions = [];
      for (const t of p.rootTasks) {
        const now = current.projects[0];
        const cmd = captureIntent(
          {
            kind: "move",
            ids: [t.id],
            start: t.id === "c" ? "2027-01-07" : tue,
          },
          normalizeStudio(current, now),
          now,
        );
        actions.push(cmd);
        current = run(current, p.id, base.day, cmd);
      }
      const newer = structuredClone(base);
      newer.revision++;
      if (off) newer.data.calendar[mon] = false;
      const pending = rebaseActions(base, {
        actions,
        project: current.projects[0],
      });
      const past = [];
      const { draft, steps } = replayWithSteps(newer, pending, false, past);
      const expected = off ? 1 : count + 1;
      if (
        draft.actions.length !== expected ||
        past.length !== Math.min(30, expected) ||
        (off && past[0].project.rootTasks[0].start)
      )
        failed.push({
          layout,
          count,
          off,
          retained: steps.length,
          oldestC: past[0]?.project.rootTasks[0].start,
        });
    }
console.log(JSON.stringify(failed));
assert.deepEqual(failed, []);
