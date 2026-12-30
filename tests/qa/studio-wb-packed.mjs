import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { replay, replace } from "../../src/ui/studio/draft.ts";
import {
  remember,
  readDraft,
  restoredSubmission,
  studioKey,
} from "../../src/ui/studio/storage.ts";
import { reconcileStudio } from "../../src/domain/studioReconcile.ts";
const memory = new Map();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: {
    setItem: (k, v) => memory.set(k, v),
    getItem: (k) => memory.get(k),
    removeItem: (k) => memory.delete(k),
  },
});
const serial = (t) => JSON.parse(JSON.stringify(t));
let count = 0;
for (const load of [0.29, 1])
  for (const owner of ["p0", "p2"]) {
    const data = sample(),
      p = data.projects[0];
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
        start: "",
        days: 1,
        rate: 1,
      })),
      studio: { order: [..."abcd"], fixed: [], batches: [] },
    });
    data.projects = [
      p,
      {
        ...p,
        id: "q",
        name: "外部",
        rootTasks: [
          {
            ...p.rootTasks[0],
            id: "ext",
            start: "2027-01-29",
            owner,
            rate: load,
            days: load,
          },
        ],
        studio: undefined,
      },
    ];
    const base = { pid: p.id, data, day: "2026-12-30", revision: 2 },
      before = { id: "group", me: { id: "viewer" }, revision: 2, data };
    const key = studioKey("viewer", "group", p.id);
    const commands = [
      { kind: "assign", ids: ["a", "b"], owner },
      { kind: "move", ids: ["a", "b"], start: "2027-01-29" },
      { kind: "priority", id: "c", target: "d" },
      { kind: "move", ids: ["a", "b"], start: "2027-02-09" },
    ];
    const paths = Array.from({ length: 5 }, (_, i) => commands.slice(0, i));
    paths.push(
      [...commands.slice(0, 1), { ...commands[1], start: "2027-02-12" }],
      [commands[2]],
    );
    const results = paths.map((path) => replay(base, path, true));
    const records = results.slice(1).map((draft, i) => ({
      writeId: "write" + i,
      actions: serial(draft.actions),
      stepOffset: 11 + i,
      cascade: [],
    }));
    for (const current of results)
      for (const format of [1, 2, 3]) {
        const actions = serial(current.actions);
        if (format < 3)
          memory.set(
            key,
            JSON.stringify({
              format,
              day: base.day,
              revision: 2,
              actions,
              attempts:
                format === 1
                  ? records
                  : records.map(({ actions: sent, ...metadata }) => {
                      let prefix = 0;
                      while (
                        prefix < Math.min(actions.length, sent.length) &&
                        JSON.stringify(actions[prefix]) ===
                          JSON.stringify(sent[prefix])
                      )
                        prefix++;
                      return { ...metadata, prefix, tail: sent.slice(prefix) };
                    }),
              stepOffset: 4,
            }),
          );
        else assert.ok(remember(key, base, actions, records, 4));
        for (let round = 0; round < 2; round++) {
          const restored = readDraft(key, base);
          assert.deepEqual(serial(restored.attempts), records);
          assert.deepEqual(serial(restored.project), serial(current.project));
          assert.equal(restored.stepOffset, 4);
          for (const [i, record] of records.entries()) {
            const next = structuredClone(replace(data, results[i + 1].project));
            reconcileStudio(data, next);
            const latest = {
              ...before,
              revision: 3,
              confirmedWrite: record.writeId,
              data: next,
              history: [{ action: "沉浸排期 · " + p.name }],
            };
            const proof = restoredSubmission(
              base,
              before,
              latest,
              restored.attempts,
            );
            assert.equal(proof?.writeId, record.writeId);
            assert.equal(proof.stepOffset, 11 + i);
            next.projects[1].name += "改名";
            assert.equal(
              restoredSubmission(base, before, latest, restored.attempts),
              undefined,
            );
            count++;
          }
          assert.ok(
            remember(
              key,
              base,
              restored.actions,
              restored.attempts,
              restored.stepOffset,
            ),
          );
        }
      }
  }
console.log({ count });
