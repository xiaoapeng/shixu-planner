import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { replay, rebaseActions } from "../../src/ui/studio/draft.ts";
const d = (n) => "2027-01-" + String(n).padStart(2, "0"),
  days = [
    4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 18, 19, 20, 21, 22, 25, 26, 27, 28, 29,
  ];
const changes = [
  [],
  ...Array.from({ length: 26 }, (_, i) => [i + 4]),
  [9, 11],
  [7, 10],
  [18, 23],
  [23, 25],
];
const counts = { safe: 0, protect: 0, missed: 0, blocked: 0 };
for (const direction of [-1, 1])
  for (const step of [1, 2, 3, 5])
    for (let i = step; i < days.length - step - 1; i++) {
      const data = sample(),
        p = data.projects[0],
        ids = [..."abc"],
        dates = [days[i], days[i + 1], days[i]];
      Object.assign(p, {
        from: d(1),
        to: d(31),
        features: [],
        marks: [],
        phases: [],
        rootTasks: ids.map((id, index) => ({
          id,
          name: id,
          owner: "p2",
          rate: 0.4,
          days: 0.4,
          start: d(dates[index]),
        })),
        studio: { order: ids, batches: [["a", "b"], ["c"]], fixed: [] },
      });
      data.projects = [
        p,
        {
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [
            {
              ...p.rootTasks[0],
              id: "ext",
              days: 0.2,
              rate: 0.2,
              start: d(days[i + step]),
            },
          ],
        },
      ];
      data.calendar = {};
      const base = { data, pid: p.id, day: "2026-12-30", revision: 2 };
      const commands = [
        { kind: "move", ids: ["a", "b"], start: d(days[i + direction * step]) },
        { kind: "split", id: "a", mode: "all" },
        { kind: "merge", id: "c", target: "b" },
        {
          kind: "move",
          ids: ["b", "c"],
          start: d(days[direction === 1 ? i - step : i + 1]),
        },
      ];
      const draft = replay(base, commands, true);
      assert.equal(draft.project.rootTasks[1].start, d(dates[1]));
      const selected = rebaseActions(base, draft);
      for (const changed of changes) {
        const remote = structuredClone(base);
        remote.revision++;
        for (const n of changed) remote.data.calendar[d(n)] = !days.includes(n);
        const candidate = replay(remote, draft.actions, true).project
          .rootTasks[1].start;
        const risk = candidate !== d(dates[1]);
        counts[risk ? "protect" : "safe"]++;
        try {
          const result = replay(remote, selected);
          if (result.project.rootTasks[1].start !== d(dates[1]))
            counts.missed++;
        } catch (e) {
          assert.match(e.message, /第 4 步未完成/);
          if (!risk) counts.blocked++;
        }
      }
    }
console.log(counts);
assert.equal(counts.missed + counts.blocked, 0);
