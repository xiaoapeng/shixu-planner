import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  run,
  createStudioBoard,
  makeStudio,
} from "../../src/ui/studio/draft.ts";
import {
  moveStudio,
  assignStudio,
  studioScope,
  studioRemaining,
} from "../../src/domain/studioCapacity.ts";
import { analyze } from "../../src/domain/plan.ts";
const day = (n) => "2027-01-" + String(n).padStart(2, "0");
function task(id, owner = "", start = "", days = 1, rate = 1) {
  return { id, name: id, owner, start, days, rate };
}
const today = day(1),
  ids = ["a", "b"];
let checked = 0;
for (const common of ["rate", "fixed", "phases"])
  for (const leave of [0, 0.19, 0.79, 1])
    for (const makeup of [false, true])
      for (const rest of [false, true])
        for (const cross of [false, true])
          for (const gate of [false, true]) {
            const data = sample(),
              p = data.projects[0],
              q = data.projects[1];
            data.projects = [p, q];
            data.calendar = { [day(6)]: !rest, [day(9)]: makeup };
            data.people[2].windows = [
              { from: day(5), to: day(5), rate: leave },
            ];
            for (const project of [p, q])
              Object.assign(project, {
                marks: [],
                features: [],
                from: day(1),
                to: day(31),
                phases: [],
                rootTasks: [],
              });
            p.rootTasks = [
              task("a", "", "", 1.17),
              {
                ...task("b", "", "", 0.31),
                predecessors: [{ id: "a", lag: 0 }],
              },
            ];
            q.phases = [
              { id: "phase1", name: "开发", date: day(1), color: 0 },
              { id: "phase2", name: "测试", date: day(7), color: 1 },
            ];
            q.overheads = [
              {
                id: "support",
                name: "看护",
                owner: "p2",
                mode: common,
                scope: "project",
                ...(common === "rate"
                  ? { rate: 0.12 }
                  : common === "fixed"
                    ? { days: 1.2 }
                    : { rates: { phase1: 0.27, phase2: 0.13 } }),
              },
            ];
            q.overheads.push({
              ...q.overheads[0],
              id: "unrelated",
              owner: "p4",
            });
            data.projects.push({
              id: "fees",
              name: "仅公共投入",
              from: day(1),
              to: day(31),
              features: [],
              phases: [],
              marks: [],
              rootTasks: [],
              overheads: ["p2", "p4", ""].map((owner, i) => ({
                id: "fee" + i,
                name: "预留" + i,
                owner,
                mode: "fixed",
                scope: "custom",
                from: day(4),
                to: day(11),
                days: 0.17,
              })),
            });
            q.features = [
              {
                id: "root",
                name: "背景",
                color: 0,
                tasks: [
                  task("early", "p0", day(4)),
                  task("other", "p1", day(6)),
                  task("third", "p3", day(8)),
                  {
                    ...task("shared", "p2", day(4), 1.2),
                    delivery: {
                      unit: "work",
                      strategy: "custom",
                      repair: 0.2,
                      profile: [0, 0.2],
                      testDays: 2,
                    },
                    predecessors: [{ id: "early", lag: 0, type: "SS" }],
                  },
                ],
              },
            ];
            q.rootTasks = [task("reserved", "p2", day(4), 0.5, 0.1)];
            q.studio = {
              order: ["early", "other", "third", "shared", "reserved"],
              batches: [],
              fixed: [
                {
                  id: "reserved",
                  from: day(4),
                  to: day(rest ? 11 : 8),
                  rate: 0.1,
                },
              ],
            };
            if (rest && makeup) q.studio.fixed[0].to = day(9);
            if (cross) p.rootTasks[0].predecessors = [{ id: "early", lag: 0 }];
            if (gate)
              p.rootTasks[1].phaseDeadline = { id: "phase2", advance: 0 };
            const snapshot = structuredClone(data);
            const project = run(data, p.id, today, {
              kind: "assign",
              ids,
              owner: "p2",
            });
            const full = assignStudio(data, p.id, ids, "p2", today);
            assert.deepEqual(project, full);
            const projected = studioScope(project, p.id);
            assert.deepEqual(
              projected.projects
                .find((x) => x.id === "fees")
                .overheads.map((x) => x.owner),
              ["p2"],
            );
            assert.equal(
              projected.projects.find((x) => x.id === q.id).overheads.length,
              cross || gate ? 2 : 1,
            );
            const originalLedger = analyze(full),
              smallLedger = analyze(projected);
            for (let i = 1; i <= 31; i++)
              assert.equal(
                studioRemaining(smallLedger, "p2", day(i), data.calendar),
                studioRemaining(originalLedger, "p2", day(i), data.calendar),
              );
            function outcome(action) {
              try {
                return { ok: true, value: action() };
              } catch (error) {
                return { ok: false, message: error.message };
              }
            }
            const expected = outcome(() =>
              moveStudio(full, p.id, ids, day(4), today),
            );
            const actual = outcome(() =>
              run(project, p.id, today, { kind: "move", ids, start: day(4) }),
            );
            assert.deepEqual(actual, expected);
            if (!gate) assert.equal(actual.ok, true);
            assert.deepEqual(data, snapshot);
            if (actual.ok)
              assert.deepEqual(actual.value.projects[1], snapshot.projects[1]);
            const board = createStudioBoard(data, p, today);
            for (const group of [
              data,
              project,
              ...(actual.ok ? [actual.value] : []),
              data,
            ]) {
              const current = group.projects[0];
              const shown = board(current),
                reference = makeStudio(group, current, today);
              for (const field of [
                "dates",
                "blocked",
                "issues",
                "released",
                "edges",
                "ranks",
                "layout",
                "numbers",
              ])
                assert.deepEqual(shown[field], reference[field], field);
              assert.deepEqual(
                shown.batchSummary(ids),
                reference.batchSummary(ids),
              );
              assert.deepEqual(shown.data, group);
              const all = shown.candidateModel();
              assert.equal(all, shown.candidateModel());
              for (const person of ["p0", "p2", "p4"])
                for (let i = 1; i <= 31; i++) {
                  const expectedDay = studioRemaining(
                    reference.model,
                    person,
                    day(i),
                    group.calendar,
                  );
                  assert.equal(
                    studioRemaining(all, person, day(i), group.calendar),
                    expectedDay,
                  );
                  if (person === "p2" && current.rootTasks[0].owner)
                    assert.equal(
                      studioRemaining(
                        shown.model,
                        person,
                        day(i),
                        group.calendar,
                      ),
                      expectedDay,
                    );
                }
            }
            assert.deepEqual(data, snapshot);
            checked++;
          }
console.log(
  checked,
  "组共享成员、跨项目依赖、阶段截止和公共投入，完整工作组与试排结果一致",
);
