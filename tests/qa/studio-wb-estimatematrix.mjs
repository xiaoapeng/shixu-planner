import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { analyze, workingDays, md, schedule } from "../../src/domain/plan.ts";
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
  refitted = 0,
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
              let month = process.env.STUDIO_ESTIMATE_MONTH ?? "2027-01";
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
                const command = { kind: "assign", ids, owner: "p2" };
                let full;
                try {
                  full = run(data, p.id, today, command);
                  assert.equal(result.refit, undefined);
                } catch (e) {
                  if (!/人力冲突/.test(e.message)) throw e;
                  full = run(data, p.id, today, { ...command, refit: true });
                  assert.ok(result.refit, "原排期不足时必须明示按余量改派");
                  refitted++;
                }
                for (const t of full.projects[0].rootTasks) {
                  const original = p.rootTasks.find((item) => item.id === t.id);
                  if (!ids.includes(t.id)) assert.deepEqual(t, original);
                  else {
                    assert.equal(t.owner, "p2");
                    assert.equal(t.days, original.days);
                    assert.equal(t.rate, original.rate);
                    if (!original.start) assert.equal(t.start, "");
                  }
                }
                const remaining = new Set(pending);
                const layout = full.projects[0].studio;
                assert.deepEqual(layout.order, order);
                assert.ok(layout.batches.every((g) => g.length >= 2));
                const heads = new Map(layout.batches.map((g) => [g[0], g]));
                for (const id of layout.order) {
                  if (!remaining.has(id)) continue;
                  const batch = heads.get(id) ?? [id];
                  for (const member of batch)
                    assert.ok(remaining.delete(member));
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
                  const slots = full.projects[0].rootTasks
                    .filter((t) => batch.includes(t.id))
                    .flatMap((t) => schedule(t, full.calendar).slots)
                    .map((t) => t.day)
                    .sort();
                  const first = slots[0].slice(0, 7),
                    last = slots.at(-1).slice(0, 7);
                  if (first > month || last < month) month = first;
                }
                assert.equal(remaining.size, 0);
                end = full.projects[0].rootTasks
                  .filter((t) => pending.includes(t.id))
                  .map((t) => schedule(t, full.calendar).end)
                  .sort()
                  .at(-1);
                assert.deepEqual(full.projects[1], data.projects[1]);
                assert.deepEqual(analyze(full).conflicts, []);
              } catch (e) {
                if (e instanceof assert.AssertionError) throw e;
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
  refitted,
  blocked,
  failed: failures.length,
  example: failures[0],
});
assert.equal(failures.length, 0);
assert.equal(checked, 8136);
assert.equal(refitted, bounded ? 1188 : 1044);
assert.equal(blocked, 0);
