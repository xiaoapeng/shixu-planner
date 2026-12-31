import assert from "node:assert/strict";
import { validate } from "../../src/server/validate.ts";
import {
  assignStudio,
  moveStudio,
  previewAssignee,
} from "../../src/domain/studioCapacity.ts";
import { schedule } from "../../src/domain/plan.ts";
const day = "2027-12-31",
  sat = "2028-01-01",
  mon = "2028-01-03",
  fri = "2028-01-07";
const task = (id, fields = {}) => ({
  id,
  name: id,
  days: 1,
  rate: 1,
  start: "",
  owner: "",
  ...fields,
});
const mixed = process.env.STUDIO_FORECAST_MIXED === "1";
const batches = [["a", "b"], ["c"], ["d", "e"]];
let cases = 0,
  checks = 0;
for (const weekend of [true, false])
  for (const dual of [true, false])
    for (const load of [0.23, 0.5, 0.87])
      for (const relation of ["FS", "SS", "SF", "FF", "none"])
        for (const start of [day, mon, fri])
          for (const owner of ["u0", "u1"]) {
            const edge = (id) =>
              relation === "none"
                ? {}
                : { predecessors: [{ id, lag: 1, type: relation }] };
            const p = {
              id: "p",
              name: "主项目",
              from: day,
              to: "2028-03-31",
              features: [],
              marks: [],
              phases: [],
              rootTasks: [
                task("a", {
                  days: 1.2,
                  ...(dual && {
                    delivery: {
                      testDays: 2,
                      unit: "work",
                      strategy: "custom",
                      repair: 0.2,
                      profile: [0, 0.2],
                    },
                  }),
                }),
                task("b", { days: 0.41 }),
                task("g", { owner: "u0", start: mon, days: 0.23 }),
                task("c", { ...edge("a"), days: 0.55 }),
                task(
                  "h",
                  mixed
                    ? { owner: "u1", start: day, rate: 0.19, days: 0.38 }
                    : {},
                ),
                task("d", { ...edge("c"), days: 1.11 }),
                task("e", { days: 0.25 }),
              ],
            };
            if (mixed)
              p.studio = {
                order: p.rootTasks.map((t) => t.id),
                batches: [],
                fixed: [{ id: "h", from: day, to: mon, rate: 0.19 }],
              };
            const q = {
              ...p,
              studio: undefined,
              id: "q",
              name: "外部",
              rootTasks: [
                task("x", {
                  owner: "u0",
                  start: day,
                  days: 1.5,
                  profile: [load, 0, 0.23],
                }),
                task("y", {
                  owner: "u1",
                  start: sat,
                  days: 1.2,
                  profile: [0.3, 0.7],
                }),
              ],
            };
            const data = validate({
              projects: [p, q],
              calendar: { [sat]: weekend, [mon]: !weekend },
              people: ["u0", "u1"].map((id) => ({
                id,
                name: id,
                color: 0,
                windows: mixed
                  ? [
                      { from: day, to: mon, rate: load },
                      {
                        from: "2028-01-04",
                        to: fri,
                        rate: id === "u0" ? 0 : 0.05,
                      },
                    ]
                  : [],
                role: "研发",
                rate: 1,
              })),
            });
            const selected = mixed ? [...batches.flat(), "g"] : batches.flat();
            const candidate = previewAssignee(data, "p", selected, owner, day);
            const snapshot = structuredClone(candidate.data);
            const next = candidate.forecast(batches);
            let applied = assignStudio(
              data,
              "p",
              selected,
              owner,
              day,
              !!candidate.refit,
            );
            assert.deepEqual(applied, candidate.data);
            for (const [i, batch] of batches.entries()) {
              const anchor = [start, day, sat][i];
              const rows = next(anchor);
              applied = moveStudio(applied, "p", batch, anchor, day);
              for (const id of batch) {
                const row = rows.find((t) => t.id === id);
                const saved = applied.projects[0].rootTasks.find(
                  (t) => t.id === id,
                );
                assert.deepEqual(
                  [row.start, row.end, row.profile],
                  [
                    saved.start,
                    schedule(saved, applied.calendar).end,
                    saved.profile,
                  ],
                  JSON.stringify({
                    weekend,
                    dual,
                    load,
                    relation,
                    start,
                    owner,
                    id,
                  }),
                );
                checks++;
              }
            }
            assert.deepEqual(candidate.data, snapshot);
            assert.deepEqual(applied.projects[1], data.projects[1]);
            cases++;
          }
console.log({ cases, checks });
