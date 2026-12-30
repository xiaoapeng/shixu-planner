import { mock } from "node:test";
import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { analyze, schedule } from "../../src/domain/plan.ts";
import { run } from "../../src/ui/studio/draft.ts";
import { validate } from "../../src/server/validate.ts";
import { gapReport } from "../../src/domain/gapReport.ts";
import { gapTrend } from "../../src/domain/gapTrend.ts";
import { studioRemaining } from "../../src/domain/studioCapacity.ts";
const day = (d, i) =>
  new Date(Date.parse(d) + i * 86400000).toISOString().slice(0, 10);
const cents = (n) => Math.round(n * 100);
let groups = 0,
  periods = 0;
for (const complete of process.env.STUDIO_COMPLETED ? ["some", "all"] : [""])
  for (const spare of [0, 31, 63])
    for (const from of ["2026-12-29", "2028-02-26", "2027-03-29"]) {
      mock.timers.enable({
        apis: ["Date"],
        now: Date.parse(from + "T04:00:00Z"),
      });
      try {
        for (let mask = 1; mask < 32; mask++)
          for (const rate of [0, 0.41, 1])
            for (const amount of [0.59, 0.61]) {
              const data = sample(),
                [p, q] = data.projects;
              data.projects = [p, q];
              data.people = [data.people[2]];
              if (spare)
                data.people.push({
                  ...data.people[0],
                  id: "backup",
                  rate: spare / 100,
                });
              const window = Array.from({ length: 5 }, (_, i) => day(from, i));
              data.calendar = Object.fromEntries(
                window.map((d, i) => [d, !!(mask & (1 << i))]),
              );
              data.people[0].windows = [
                { from: window[1], to: window[3], rate },
              ];
              const open = (d) =>
                data.calendar[d] ?? ![0, 6].includes(new Date(d).getUTCDay());
              const cap = (d) =>
                d >= window[1] && d <= window[3] ? cents(rate) : 100;
              const slots = Array.from({ length: 30 }, (_, i) =>
                day(from, i),
              ).filter(open);
              const task = (id, days, owner = "p2", start = from) => ({
                id,
                name: id,
                role: data.people[0].role,
                owner,
                start,
                days,
                rate: 1,
              });
              for (const project of [p, q])
                Object.assign(project, {
                  from,
                  to: window.at(-1),
                  marks: [],
                  features: [],
                  phases: [],
                  rootTasks: [],
                });
              p.rootTasks = [task("a", 0.47, "p2", ""), task("un", 0.36, "")];
              p.overheads = [
                {
                  id: "public",
                  name: "预留",
                  owner: "p2",
                  scope: "project",
                  mode: "rate",
                  rate: 0.12,
                },
              ];
              const n = window.filter(open).length;
              q.rootTasks = [
                { ...task("fixed", (n * 40) / 100), rate: 0.4 },
                { ...task("other", amount), rate: amount },
                task("outside", 0.27, ""),
              ];
              if (complete) {
                q.rootTasks[1].actual = from;
                q.rootTasks[2].actual = from;
                if (complete === "all") q.rootTasks[0].actual = from;
              }
              q.studio = {
                order: ["fixed", "other", "outside"],
                batches: [],
                fixed: [{ id: "fixed", from, to: q.to, rate: 0.4 }],
              };
              const original = validate(data);
              const next = run(original, p.id, from, {
                kind: "move",
                ids: ["a"],
                start: from,
              });
              const saved = validate(
                JSON.parse(JSON.stringify(next)),
                original,
              );
              const model = analyze(saved),
                report = gapReport({ data: saved }, model);
              const expected = new Map();
              let left = 47;
              for (const [i, d] of slots.entries()) {
                const overhead = i < n ? 12 : 0,
                  external = (i < n ? 40 : 0) + (i === 0 ? cents(amount) : 0),
                  mine = Math.min(
                    left,
                    Math.max(0, cap(d) - overhead - external),
                  );
                left -= mine;
                expected.set(d, {
                  mine,
                  overhead,
                  external,
                  un: i ? 0 : 36,
                  out: i || complete ? 0 : 27,
                });
                assert.equal(
                  cents(studioRemaining(model, "p2", d, data.calendar)),
                  cap(d) - mine - overhead - external,
                );
              }
              assert.equal(left, 0);
              assert.deepEqual(
                schedule(saved.projects[0].rootTasks[0], data.calendar).slots,
                [...expected]
                  .filter(([, x]) => x.mine)
                  .map(([day, x]) => ({ day, load: x.mine / 100 })),
              );
              for (const unit of ["month", "quarter"])
                for (const scope of ["all", "project", "branch"]) {
                  const rows = gapTrend(
                    scope === "all"
                      ? report.projects
                      : report.projects.slice(0, 1),
                    data.calendar,
                    unit,
                    model,
                    scope === "branch" ? new Set(["a"]) : undefined,
                  );
                  for (const r of rows) {
                    let supply = 0,
                      occupied = 0,
                      demand = 0,
                      all = 0,
                      unassigned = 0,
                      excess = 0,
                      shortage = 0;
                    for (let d = r.from; d <= r.to; d = day(d, 1)) {
                      if (!open(d)) continue;
                      supply += cap(d) + spare;
                      if (!expected.has(d)) continue;
                      const { mine, overhead, external, un, out } =
                        expected.get(d);
                      const total = mine + overhead + external + un + out;
                      const unlocked =
                        complete === "all"
                          ? 0
                          : complete === "some"
                            ? Math.min(external, 40)
                            : external;
                      const over = Math.min(
                        mine + overhead + unlocked,
                        Math.max(0, mine + overhead + external - cap(d)),
                      );
                      const lacking = Math.max(
                        0,
                        un +
                          out -
                          spare -
                          Math.max(0, cap(d) - mine - overhead - external),
                      );
                      if (scope === "all") {
                        excess += over;
                        shortage += lacking;
                      }
                      if (scope === "project") {
                        if (over)
                          excess += Math.round(
                            (over * (overhead + mine)) /
                              (mine + overhead + unlocked),
                          );
                        if (lacking)
                          shortage += Math.round((lacking * un) / (un + out));
                      }
                      all += total;
                      demand +=
                        scope === "all"
                          ? total
                          : mine + (scope === "project" ? un + overhead : 0);
                      occupied += Math.min(
                        cap(d),
                        scope === "all"
                          ? 0
                          : external + (scope === "branch" ? overhead : 0),
                      );
                      unassigned +=
                        scope === "all"
                          ? un + out
                          : scope === "project"
                            ? un
                            : 0;
                    }
                    assert.deepEqual(
                      [
                        r.capacity,
                        r.occupied,
                        r.demand,
                        r.groupDemand,
                        r.unassigned,
                        r.balance,
                      ].map(cents),
                      [
                        supply,
                        occupied,
                        demand,
                        all,
                        unassigned,
                        supply - occupied - demand,
                      ],
                    );
                    assert.deepEqual(
                      [r.conflict, r.shortage, r.gap].map(cents),
                      [excess, shortage, unassigned + excess],
                    );
                    periods++;
                  }
                }
              groups++;
            }
      } finally {
        mock.timers.reset();
      }
    }
console.log({ groups, periods });
