import assert from "node:assert/strict";
import {
  captureIntent,
  recordResult,
  run,
  replay,
  rebaseActions,
} from "../../src/ui/studio/draft.ts";
import { sample } from "../../src/domain/sample.ts";
const failed = [];
let blocked = 0,
  ok = 0;
for (const prior of [false, true])
  for (const part of ["a", "b", "both"])
    for (const owner of ["", "p2", "p0"])
      for (const amount of [0, 0.35, 1]) {
        const data = sample(),
          p = data.projects[0];
        data.projects = [p];
        data.calendar = {};
        p.from = "2027-01-04";
        p.to = "2027-02-26";
        p.marks = [];
        p.features = [];
        p.phases = [];
        p.rootTasks = [..."abcd"].map((id) => ({
          id,
          name: id,
          start: "",
          owner: id < "c" ? "p2" : "",
          days: 1,
          rate: 1,
        }));
        p.studio = { order: [..."abcd"], batches: [["a", "b"]], fixed: [] };
        data.projects.push({
          ...p,
          id: "q",
          name: "外部",
          studio: undefined,
          rootTasks: [{ ...p.rootTasks[3], id: "ext" }],
        });
        const base = { data, pid: p.id, revision: 2, day: "2026-12-30" };
        let current = data;
        const actions = [];
        const doStep = (cmd) => {
          const at = current.projects[0];
          const intent = captureIntent(cmd, at.studio, at);
          current = run(current, p.id, base.day, intent);
          actions.push(recordResult(intent, current.projects[0]));
        };
        const ids = ["a", "b"];
        if (prior) doStep({ kind: "assign", ids, owner: "p0" });
        doStep({ kind: "move", ids, start: p.from });
        if (part !== "both") doStep({ kind: "split", id: part, mode: "all" });
        const released = part === "both" ? ids : [part];
        doStep({ kind: "release", ids: released });
        if (owner) doStep({ kind: "assign", ids: released, owner });
        doStep({ kind: "priority", id: "c", target: "d" });
        const draft = { actions, project: current.projects[0] };
        const remote = structuredClone(base);
        remote.revision++;
        if (amount)
          Object.assign(remote.data.projects[1].rootTasks[0], {
            start: p.from,
            owner: prior ? "p0" : "p2",
            days: amount,
            rate: amount,
          });
        let next;
        try {
          next = replay(remote, rebaseActions(base, draft));
        } catch (e) {
          assert.match(e.message, /第 \d+ 步未完成/);
          blocked++;
          continue;
        }
        const altered = next.project.rootTasks
          .filter((t) => released.includes(t.id) && (t.start || t.profile))
          .map((t) => t.id);
        if (altered.length)
          failed.push({ prior, part, owner, amount, altered });
        else ok++;
      }
console.log({
  ok,
  blocked,
  failures: failed.length,
  first: failed.slice(0, 3),
});
assert.deepEqual(failed, []);
