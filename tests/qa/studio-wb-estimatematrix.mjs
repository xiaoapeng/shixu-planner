import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { workingDays, md, schedule } from "../../src/domain/plan.ts";
import {
  preview,
  assignmentRequests,
  assignmentBalance,
} from "../../src/ui/studio/assignment.ts";
import {
  makeStudio,
  suggestDay,
  run,
  monthDays,
} from "../../src/ui/studio/draft.ts";
const bounded = process.env.STUDIO_BOUNDED === "1";
const today = "2026-12-30";
const failures = [];
const independent = process.env.STUDIO_INDEPENDENT === "1";
let checked = 0,
  blocked = 0;
for (const manual of [undefined, 0, -1])
  for (const tight of [false, true])
    for (let mask = 1; mask < 32; mask++)
      for (const dated of [0, 2, 10, 21])
        for (const off of [false, true])
          for (const rest of [false, true])
            for (const dependency of [
              "2027-01-28",
              "2027-01-29",
              "2027-02-05",
            ]) {
              const data = sample(),
                p = data.projects[0];
              data.projects = [p];
              const order = [..."abcde"],
                ids = order.filter((id, i) => mask & (1 << i));
              data.calendar = off
                ? { "2027-01-30": true, "2027-02-01": false }
                : {};
              Object.assign(p, {
                from: "2027-01-04",
                to: "2027-03-31",
                features: [],
                phases: [],
                marks: [],
                rootTasks: order.map((id, i) => ({
                  id,
                  name: id,
                  start:
                    dated & (1 << i)
                      ? [
                          "2027-01-14",
                          "2027-01-05",
                          "2027-01-27",
                          "2027-01-21",
                          "2027-02-01",
                        ][i]
                      : "",
                  days: i % 2 ? 0.18 : 0.53,
                  rate: 0.55,
                  owner: "",
                })),
              });
              const make = (id, owner, start, days) => ({
                id,
                name: id,
                days,
                rate: days,
                start,
                owner,
              });
              data.projects.push({
                ...p,
                id: "other",
                rootTasks: [
                  make("source", "p3", dependency, 0.6),
                  make("capacity", "p2", "2027-01-04", 0.48),
                ],
              });
              if (tight)
                data.projects[1].rootTasks.push(
                  make("tight", "p2", "2027-01-05", 0.83),
                );
              if (!p.rootTasks[0].start)
                p.rootTasks[0].predecessors = [{ id: "source", lag: 0 }];
              const pending = ids.filter(
                (id) => !p.rootTasks.find((t) => t.id === id).start,
              );
              if (!pending.length) continue;
              let month = "2027-01";
              const firstDay = monthDays(month, data, rest)[0];
              const startFor =
                manual === undefined ? undefined : pending.at(manual);
              if (startFor)
                p.rootTasks.find((t) => t.id === startFor).owner = "p3";
              const requested = new Map();
              if (independent) {
                let previous = -2,
                  group = -1;
                for (const id of pending) {
                  const index = order.indexOf(id);
                  if (previous + 1 !== index) group++;
                  previous = index;
                  if (group !== 1 || startFor === id)
                    requested.set(
                      id,
                      ["2027-01-31", "2027-02-06", "2027-01-22"][group],
                    );
                  p.rootTasks[index].owner = "p3";
                }
              }
              if (bounded) {
                if (off) p.freezeUntil = "2027-01-29";
                else p.from = "2027-01-28";
                for (const t of p.rootTasks)
                  if (t.start) t.start = "2027-02-04";
                data.people[2].windows = [
                  { from: "2027-02-02", to: "2027-02-03", rate: 0.58 },
                ];
                data.projects[1].rootTasks.push({
                  ...make("bridge", "p2", "2027-01-28", 0.85),
                  rate: 0.65,
                  profile: [0.61, 0.12, 0.12],
                });
                if (tight)
                  data.projects[1].rootTasks.push(
                    make("late", "p2", "2027-02-04", 0.48),
                  );
              }
              const ctx = makeStudio(data, p, today);
              const planned = assignmentRequests(ctx, ids, requested);
              assert.equal(planned.conflict, "");
              const initial =
                requested.get(startFor) ??
                planned.starts.get(pending[0]) ??
                (startFor ? "2027-01-31" : suggestDay(ctx, ids, firstDay));
              const start = bounded
                ? assignmentBalance(
                    { ctx, ids, start: initial, firstDay, startFor, requested },
                    planned.starts,
                  ).date
                : workingDays(initial, data.calendar, 1).next().value;
              const gen = preview(
                { ctx, ids, start, firstDay, startFor, requested },
                "p2",
              );
              let out = gen.next();
              while (!out.done) out = gen.next();
              const result = out.value;
              let end = "",
                failure = "";
              try {
                let full = run(data, p.id, today, {
                  kind: "assign",
                  ids,
                  owner: "p2",
                });
                for (const batch of full.projects[0].studio.batches.filter(
                  (g) => pending.includes(g[0]),
                )) {
                  const board = makeStudio(full, full.projects[0], today);
                  const anchor =
                    batch
                      .map((id) => requested.get(id))
                      .find((v) => v !== undefined) ??
                    (batch.includes(startFor)
                      ? initial
                      : suggestDay(
                          board,
                          batch,
                          monthDays(month, full, rest)[0],
                        ));
                  full = run(full, p.id, today, {
                    kind: "move",
                    ids: batch,
                    start: anchor,
                  });
                  const first = schedule(
                    full.projects[0].rootTasks.find((t) => t.id === batch[0]),
                    full.calendar,
                  );
                  if (
                    first.start.slice(0, 7) > month ||
                    first.end.slice(0, 7) < month
                  )
                    month = first.start.slice(0, 7);
                }
                end = full.projects[0].rootTasks
                  .filter((t) => pending.includes(t.id))
                  .map((t) => schedule(t, full.calendar).end)
                  .sort()
                  .at(-1);
                assert.deepEqual(full.projects[1], data.projects[1]);
              } catch (e) {
                failure = e.message;
                blocked++;
              }
              checked++;
              if (
                failure
                  ? result.reason !== failure
                  : !result.label.endsWith(md(end) + " 完成")
              )
                failures.push({
                  manual,
                  tight,
                  mask,
                  dated,
                  off,
                  rest,
                  dependency,
                  start,
                  end,
                  failure,
                  result,
                });
            }
console.log({
  checked,
  blocked,
  failed: failures.length,
  example: failures[0],
});
assert.equal(failures.length, 0);
