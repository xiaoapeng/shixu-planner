import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  rebaseActions,
  replay,
  projectSignature,
} from "../../src/ui/studio/draft.ts";
import {
  refreshStudioCalendar,
  fixedStudioDays,
} from "../../src/domain/studioCalendar.ts";
import { validate } from "../../src/server/validate.ts";
const fri = "2027-01-29",
  sat = "2027-01-30",
  sun = "2027-01-31",
  mon = "2027-02-01",
  tue = "2027-02-02";
const ids = ["a"],
  release = { kind: "release", ids },
  assign = { kind: "assign", owner: "p0", ids };
const failures = {};
let same = 0,
  protectedCount = 0;
for (const days of [1, 3, 7, 15])
  for (let next = 1; next < 16; next++)
    for (const owner of ["p2", "p0"])
      for (const rate of [0.01, 0.17, 0.99])
        for (const to of [mon, tue]) {
          const calendar = (mask) =>
            Object.fromEntries(
              [fri, sat, sun, mon].map((day, i) => [day, !!(mask & (1 << i))]),
            );
          const data = sample(),
            p = data.projects[0];
          data.projects = [p];
          data.calendar = calendar(days);
          Object.assign(p, {
            from: fri,
            to: "2027-03-31",
            phases: [],
            features: [],
            marks: [],
            rootTasks: [
              {
                id: "a",
                name: "任务",
                start: fri,
                owner: "p2",
                days: fixedStudioDays(fri, mon, 0.4, data.calendar),
                rate: 0.4,
              },
            ],
            studio: {
              order: ids,
              batches: [],
              fixed: [{ id: "a", from: fri, to: mon, rate: 0.4 }],
            },
          });
          const base = { data, day: "2026-12-30", pid: p.id, revision: 2 },
            remote = structuredClone(base);
          remote.revision++;
          remote.data.calendar = calendar(next);
          refreshStudioCalendar(data, remote.data);
          const fixed = { kind: "fix", id: "a", from: fri, to, owner, rate };
          const direct = replay(base, [fixed], true);
          const expected = replay(remote, [fixed], true);
          for (const [name, steps] of Object.entries({
            edit: [fixed],
            recreate: [release, fixed],
            reassign: [release, assign, fixed],
            drop: [release],
            pending: [release, assign],
          })) {
            const draft = replay(base, steps, true);
            const keep = steps.at(-1) === fixed;
            if (keep)
              assert.equal(
                projectSignature(draft.project),
                projectSignature(direct.project),
              );
            const shouldBlock =
              !keep &&
              remote.data.projects[0].rootTasks[0].days !== p.rootTasks[0].days;
            let rebuilt;
            try {
              rebuilt = replay(remote, rebaseActions(base, draft));
            } catch (error) {
              assert.match(error.message, /第 [123] 步未完成/);
              if (shouldBlock) protectedCount++;
              else failures[name] = (failures[name] ?? 0) + 1;
              continue;
            }
            assert.ok(!shouldBlock);
            assert.equal(
              projectSignature(rebuilt.project),
              projectSignature(keep ? expected.project : draft.project),
            );
            const result = { ...remote.data, projects: [rebuilt.project] };
            const json = JSON.parse(JSON.stringify(result));
            assert.deepEqual(validate(json, remote.data), json);
            same++;
          }
        }
console.log({ same, protectedCount, failures });
assert.deepEqual(failures, {});
