import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { splitNode } from "../../src/domain/tree.ts";
import { makeLeaf } from "../../src/domain/treeActions.ts";
import { reconcileStudio } from "../../src/domain/studioReconcile.ts";
import { analyze, schedule } from "../../src/domain/plan.ts";
import { studioRemaining } from "../../src/domain/studioCapacity.ts";
import { validate } from "../../src/server/validate.ts";
const days = ["2027-01-29", "2027-01-30", "2027-01-31", "2027-02-01"];
const calendar = (mask) =>
  Object.fromEntries(days.map((d, i) => [d, !!(mask & (1 << i))]));
const count = (mask) => days.filter((_, i) => mask & (1 << i)).length;
const json = (v) => JSON.parse(JSON.stringify(v));
let accepted = 0,
  rejected = 0;
for (const rate of [0.01, 0.37, 0.99])
  for (let initial = 1; initial < 16; initial++) {
    const data = sample(),
      p = data.projects[0];
    data.calendar = calendar(initial);
    data.projects = [p];
    Object.assign(p, {
      from: days[0],
      to: "2027-03-01",
      phases: [],
      marks: [],
      features: [],
      rootTasks: [
        {
          id: "a",
          name: "交付",
          owner: "p2",
          days: Number((rate * count(initial)).toFixed(2)),
          rate,
          start: days[0],
        },
      ],
      studio: {
        order: ["a"],
        batches: [],
        fixed: [{ id: "a", from: days[0], to: days[3], rate }],
      },
    });
    data.projects.push({
      ...p,
      id: "q",
      name: "外部",
      studio: undefined,
      rootTasks: [
        {
          ...p.rootTasks[0],
          id: "b",
          name: "外部占用",
          days: 0.8,
          rate: 0.8,
          profile: [0.19, 0.61],
          predecessors: [{ id: "a", lag: 0 }],
        },
      ],
    });
    delete data.projects[1].studio;
    const base = validate(json(data)),
      original = structuredClone(base);
    for (let next = 0; next < 16; next++) {
      const local = structuredClone(base);
      splitNode(local.projects[0], "a", "child");
      local.calendar = calendar(next);
      if (!next) {
        assert.throws(() => validate(json(local), base), /没有工作日/);
        assert.throws(() => reconcileStudio(base, local), /没有工作日/);
        rejected++;
        continue;
      }
      const remote = validate(json(local), base);
      reconcileStudio(base, local);
      const once = json(local);
      reconcileStudio(base, local);
      assert.deepEqual(json(local), once);
      assert.deepEqual(validate(json(local), base), remote);
      const workdays = days.filter((d) => remote.calendar[d]);
      const t = remote.projects[0].features[0].tasks[0];
      assert.equal(remote.projects[0].studio.fixed[0].id, "child");
      assert.deepEqual(
        schedule(t, remote.calendar).slots,
        workdays.map((day) => ({ day, load: rate })),
      );
      const model = analyze(remote);
      for (const [i, d] of workdays.entries())
        assert.equal(
          studioRemaining(model, "p2", d, remote.calendar),
          Number((1 - rate - ([0.19, 0.61][i] ?? 0)).toFixed(2)) || 0,
        );
      const reverse = structuredClone(remote);
      makeLeaf(reverse.projects[0], "a", 1, reverse.projects);
      reverse.calendar = calendar(initial);
      const final = validate(json(reverse), remote);
      reconcileStudio(remote, reverse);
      assert.deepEqual(validate(json(reverse), remote), final);
      assert.deepEqual(final.projects[0].studio, base.projects[0].studio);
      assert.deepEqual(
        schedule(final.projects[0].rootTasks[0], final.calendar),
        schedule(p.rootTasks[0], base.calendar),
      );
      assert.deepEqual(final.projects[1], base.projects[1]);
      accepted++;
    }
    assert.deepEqual(base, original);
  }
console.log({ accepted, rejected });
