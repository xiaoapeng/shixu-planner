import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  rebaseActions,
  replay,
  projectSignature,
} from "../../src/ui/studio/draft.ts";
const day = (i) => "2027-01-" + String(i).padStart(2, "0");
const changes = {
  rename: { name: "修改名称" },
  rate: { rate: 0.5 },
  days: { days: 1.25 },
  profile: { profile: [0.15, 0.65] },
  none: {},
};
let accepted = 0,
  blocked = 0;
for (const kind of [
  "first",
  "refit",
  "fix",
  "translate",
  "release",
  "assign",
  "rank",
])
  for (const [field, update] of Object.entries(changes))
    for (const prefix of [false, true])
      for (const stored of [false, true]) {
        const data = sample(),
          p = data.projects[0];
        data.projects = [p];
        data.calendar = {};
        Object.assign(p, {
          features: [],
          marks: [],
          phases: [],
          from: day(1),
          to: day(31),
          rootTasks: ["a", "b", "c", "d"].map((id) => ({
            id,
            name: id,
            start: id === "a" && kind !== "first" ? day(4) : "",
            owner: id === "a" ? "p2" : "",
            days: 1,
            rate: 1,
          })),
          studio: { order: ["a", "b", "c", "d"], batches: [["a"]], fixed: [] },
        });
        const base = { pid: p.id, day: "2026-12-30", revision: 2, data };
        const cmd = {
          first: { kind: "move", ids: ["a"], start: day(8) },
          refit: { kind: "move", ids: ["a"], start: day(8), refit: true },
          fix: {
            kind: "fix",
            id: "a",
            from: day(8),
            to: day(11),
            rate: 0.35,
            owner: "p2",
          },
          translate: { kind: "move", ids: ["a"], start: day(8) },
          release: { kind: "release", ids: ["a"] },
          assign: { kind: "assign", ids: ["a"], owner: "p0" },
          rank: { kind: "priority", id: "a", target: "b" },
        }[kind];
        const first = { kind: "priority", id: "c", target: "d" };
        const start = prefix ? replay(base, [first], true).project : p;
        let draft = replay(base, prefix ? [first, cmd] : [cmd], true);
        if (stored)
          draft = replay(base, JSON.parse(JSON.stringify(draft.actions)), true);
        const remote = structuredClone(base);
        remote.revision++;
        remote.data.projects[0] = structuredClone(start);
        const before = remote.data.projects[0].rootTasks[0];
        Object.assign(before, update);
        const old = projectSignature(remote.data.projects[0]);
        const actions = rebaseActions(base, draft, Number(prefix));
        const attempt = () => replay(remote, actions);
        const overwrite = ["first", "refit", "fix"].includes(kind);
        if (overwrite && ["days", "rate", "profile"].includes(field)) {
          assert.throws(
            attempt,
            new RegExp("第 " + (prefix ? 2 : 1) + " 步.*投入已变化"),
          );
          blocked++;
        } else {
          const result = attempt();
          const after = result.project.rootTasks[0];
          assert.equal(after.name, before.name);
          if (!overwrite)
            for (const key of ["days", "rate", "profile"])
              assert.deepEqual(after[key], before[key]);
          assert.equal(
            result.actions.some(
              (a) => "originalLoads" in a || "draftStep" in a,
            ),
            false,
          );
          accepted++;
        }
        assert.equal(projectSignature(remote.data.projects[0]), old);
      }
console.log({ accepted, blocked });
