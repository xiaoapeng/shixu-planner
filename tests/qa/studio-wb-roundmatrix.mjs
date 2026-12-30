import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  captureIntent,
  run,
  recordResult,
  rebaseActions,
  replay,
  projectSignature,
} from "../../src/ui/studio/draft.ts";
const failures = new Map();
let count = 0,
  merged = 0,
  blocked = 0;
function* arrangements(ids) {
  if (!ids.length) {
    yield [];
    return;
  }
  for (const id of ids)
    for (const tail of arrangements(ids.filter((k) => k !== id)))
      yield [id, ...tail];
}
for (let n = 3; n <= 7; n++)
  for (let i = 1; i < n - 1; i++)
    for (const front of [false, true])
      for (const mode of ["detach", "one", "fix"])
        for (const dated of [false, true])
          for (const cached of [false, true]) {
            const data = sample(),
              p = data.projects[0],
              ids = [..."abcdefg"].slice(0, n),
              id = ids[i];
            data.projects = [p];
            data.calendar = {};
            Object.assign(p, {
              from: "2027-01-01",
              to: "2027-03-31",
              features: [],
              phases: [],
              marks: [],
              rootTasks: ids.map((id) => ({
                id,
                name: id,
                days: 0.1,
                rate: 0.1,
                owner: "p2",
                start: dated ? "2027-01-05" : "",
              })),
              studio: { order: ids, batches: [ids], fixed: [] },
            });
            const base = { pid: p.id, day: p.from, data, revision: 2 };
            let next = data;
            const actions = [];
            for (const action of [
              { kind: "priority", id, target: front ? ids[0] : ids.at(-1) },
              mode === "fix"
                ? {
                    kind: "fix",
                    id,
                    from: "2027-01-04",
                    to: "2027-01-06",
                    rate: 0.1,
                    owner: "p2",
                  }
                : { kind: "split", id, mode },
              { kind: "release", ids: ids.filter((k) => k !== id) },
              { kind: "priority", id, target: ids[i + (front ? -1 : 1)] },
            ]) {
              const q = next.projects[0];
              const cmd = captureIntent(action, q.studio, q);
              next = run(next, p.id, p.from, cmd);
              actions.push(recordResult(cmd, next.projects[0]));
            }
            assert.deepEqual(next.projects[0].studio.order, ids);
            const past = [];
            const draft = replay(
              base,
              JSON.parse(JSON.stringify(actions)),
              true,
              past,
            );
            const commands = rebaseActions(
              base,
              cached ? { ...draft, past } : draft,
            );
            const newer = structuredClone(base);
            newer.revision++;
            newer.data.projects[0].name += "改";
            try {
              const result = replay(newer, commands);
              assert.equal(
                projectSignature(result.project),
                projectSignature({
                  ...draft.project,
                  name: newer.data.projects[0].name,
                }),
              );
            } catch (e) {
              if (!/批次内的顺序已变化/.test(e.message)) throw e;
              failures.set(mode, (failures.get(mode) || 0) + 1);
            }
            if (process.env.STUDIO_CUT_ORDER && n <= 5 && cached) {
              const layout = newer.data.projects[0].studio;
              for (const order of arrangements(ids)) {
                layout.order = order;
                layout.batches = [order.slice()];
                let adjusted;
                try {
                  adjusted = replay(newer, commands);
                } catch (e) {
                  assert.match(e.message, /第 [1-4] 步未完成/);
                  assert.notDeepEqual(order, ids);
                  blocked++;
                  continue;
                }
                assert.deepEqual(adjusted.project.studio.order, order);
                assert.deepEqual(
                  adjusted.project.studio.batches,
                  draft.project.studio.batches,
                );
                assert.deepEqual(
                  adjusted.project.rootTasks,
                  draft.project.rootTasks,
                );
                merged++;
              }
            }
            count++;
          }
console.log({ count, merged, blocked, failures: Object.fromEntries(failures) });
assert.equal(failures.size, 0);
