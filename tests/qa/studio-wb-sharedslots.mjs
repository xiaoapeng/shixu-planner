import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { moveStudio, studioBlocked } from "../../src/domain/studioCapacity.ts";
const day = (i) => "2027-01-" + String(i).padStart(2, "0");
const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
const counts = { moved: 0, blocked: 0 };
for (const makeup of [false, true])
  for (const rest of [false, true])
    for (const target of [3, 4, 5, 6, 9, 11])
      for (const protection of [
        "none",
        "locked",
        "actual",
        "dev",
        "freeze",
        "past",
      ])
        for (let k = 0; k < 8; k++) {
          const data = sample(),
            p = data.projects[0];
          data.projects = [p];
          data.calendar = { [day(6)]: !rest, [day(9)]: makeup };
          const today = day(protection === "past" ? 5 : 1);
          const tasks = ids.map((id, i) => ({
            id,
            name: id,
            start: day(7),
            owner: "p2",
            days: 0.08,
            rate: 0.04,
            ...(i === 1 || i === 4
              ? { profile: [0, 0.03, 0.05] }
              : i === 3
                ? {
                    delivery: {
                      repair: 0.04,
                      strategy: "custom",
                      profile: [0, 0.04],
                      testDays: 2,
                      unit: "work",
                    },
                  }
                : {}),
          }));
          const selected = tasks[k];
          if (protection === "locked") selected.locked = true;
          if (protection === "actual") selected.actual = day(8);
          if (protection === "dev") tasks[3].delivery.actual = day(7);
          if (protection === "freeze") p.freezeUntil = day(4);
          if (k % 2) selected.start = day(8);
          Object.assign(p, {
            from: day(1),
            to: day(31),
            phases: [],
            marks: [],
            rootTasks: tasks.slice(0, 3),
            features: [
              { id: "mid", name: "父", color: 0, tasks: tasks.slice(3, 6) },
              { id: "tail", name: "尾", color: 1, tasks: tasks.slice(6) },
            ],
            studio: { order: ids, batches: [ids], fixed: [] },
          });
          const original = structuredClone(data);
          const working = Array.from({ length: 25 }, (_, i) =>
            day(i + 1),
          ).filter(
            (date) =>
              data.calendar[date] ??
              ![0, 6].includes(new Date(date).getUTCDay()),
          );
          const start = working.findIndex((d) => d >= day(target));
          const expected = tasks.map((t) => ({
            ...t,
            start: working[start + Number(t.start === day(8))],
          }));
          const blocked = [...tasks, ...expected].find((t) =>
            studioBlocked(t, p, data.calendar, today),
          );
          const move = () => moveStudio(data, p.id, ids, day(target), today);
          if (blocked) {
            assert.throws(move, (e) =>
              e.message.includes(
                "「" +
                  blocked.name +
                  "」" +
                  studioBlocked(blocked, p, data.calendar, today),
              ),
            );
            counts.blocked++;
          } else {
            const after = move().projects[0];
            assert.deepEqual(
              [...after.rootTasks, ...after.features.flatMap((f) => f.tasks)],
              expected,
            );
            counts.moved++;
          }
          assert.deepEqual(data, original);
        }
console.log(counts);
