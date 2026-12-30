import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { run } from "../../src/ui/studio/draft.ts";
import { analyze } from "../../src/domain/plan.ts";
import {
  studioScope,
  studioRemaining,
  moveStudio,
} from "../../src/domain/studioCapacity.ts";
const day = (n) => "2027-01-" + String(n).padStart(2, "0");
let cases = 0;
for (let directions = 0; directions < 16; directions++)
  for (let phases = 0; phases < 16; phases++)
    for (const shared of [false, true]) {
      const data = sample();
      data.calendar = { [day(6)]: false, [day(9)]: true };
      data.people[2].windows = [{ from: day(5), to: day(5), rate: 0.33 }];
      data.projects = Array.from({ length: 7 }, (_, i) => ({
        id: "project" + i,
        name: "项目" + i,
        from: day(1),
        to: day(31),
        marks: [],
        features: [],
        phases: [
          { id: "phase" + i, date: day(28), color: 0, name: "阶段" + i },
        ],
        rootTasks: Array.from({ length: 4 }, (_, j) => ({
          id: "t" + i + j,
          name: "工作" + j,
          days: i === 0 && !j ? 1.39 : 0.11,
          rate: i === 0 && !j ? 0.83 : 0.11,
          start: i === 0 && !j ? "" : day(4 + i + j),
          owner:
            (i === 0 && !j) || (shared && i >= 5 && !j)
              ? "p2"
              : i < 5
                ? "p0"
                : "p1",
        })),
      }));
      const p = data.projects[0];
      for (let i = 0; i < 6; i++) {
        if (i === 4) continue;
        const a = i + Number(!!(directions & (1 << i))),
          b = i * 2 + 1 - a;
        const t = data.projects[b].rootTasks[0];
        if (phases & (1 << i))
          data.projects[b].rootTasks[t.phaseDeadline ? 1 : 0].phaseDeadline = {
            id: "phase" + a,
            advance: 0,
          };
        else
          t.predecessors = [
            ...(t.predecessors ?? []),
            { id: "t" + a + "0", type: "FS", lag: 0 },
          ];
      }
      const original = structuredClone(data),
        scope = studioScope(data, p.id);
      for (const q of data.projects.slice(0, 5))
        assert.deepEqual(
          scope.projects.find((x) => x.id === q.id),
          q,
        );
      assert.equal(scope.projects.length, shared ? 7 : 5);
      const projected = analyze(scope),
        full = analyze(data);
      for (let d = 1; d <= 20; d++)
        assert.equal(
          studioRemaining(projected, "p2", day(d), data.calendar),
          studioRemaining(full, "p2", day(d), data.calendar),
        );
      const outcome = (fn) => {
        try {
          return fn();
        } catch (e) {
          return e.message;
        }
      };
      const actual = outcome(() =>
        run(data, p.id, day(1), { kind: "move", ids: ["t00"], start: day(4) }),
      );
      const expected = outcome(() =>
        moveStudio(data, p.id, ["t00"], day(4), day(1)),
      );
      assert.deepEqual(actual, expected);
      assert.equal(typeof actual, "object");
      assert.deepEqual(data, original);
      cases++;
    }
console.log(
  cases,
  "组跨项目依赖及阶段截止双向传递，含独立项目共享人力，结果一致",
);
