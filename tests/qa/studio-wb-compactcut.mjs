import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import {
  captureIntent,
  run,
  recordResult,
  rebaseActions,
  replay,
  projectSignature,
} from "../../src/ui/studio/draft.ts";
const data = sample(),
  p = data.projects[0];
data.projects = [p];
data.calendar = {};
Object.assign(p, {
  from: "2027-01-01",
  to: "2027-03-31",
  features: [],
  phases: [],
  marks: [],
  rootTasks: [..."abc"].map((id) => ({
    id,
    name: id,
    days: 0.2,
    rate: 0.2,
    owner: "p2",
    start: "",
  })),
  studio: { order: [..."abc"], batches: [[..."abc"]], fixed: [] },
});
const base = { pid: p.id, day: p.from, data, revision: 2 };
let next = data;
const actions = [];
for (const action of [
  { kind: "priority", id: "b", target: "a" },
  { kind: "split", id: "b", mode: "detach" },
  { kind: "release", ids: ["a", "c"] },
  { kind: "priority", id: "b", target: "a" },
]) {
  const q = next.projects[0];
  const cmd = captureIntent(action, q.studio, q);
  next = run(next, p.id, p.from, cmd);
  actions.push(recordResult(cmd, next.projects[0]));
  console.log(next.projects[0].studio);
}
const draft = replay(base, actions, true);
const commands = rebaseActions(base, draft);
console.log(commands.map((c) => c.draftStep));
const result = replay(base, commands);
assert.equal(projectSignature(result.project), projectSignature(draft.project));
