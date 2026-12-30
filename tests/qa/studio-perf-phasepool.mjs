import assert from "node:assert/strict";
import { sample } from "../../src/domain/sample.ts";
import { add, analyze } from "../../src/domain/plan.ts";
import { validate } from "../../src/server/validate.ts";
import { createStudioBoard, run } from "../../src/ui/studio/draft.ts";
const from = "2027-01-04";
for (const n of [10, 25, 50]) {
  let reference;
  for (const mode of ["custom", "phase", "phases"]) {
    const data = sample(),
      p = data.projects[0];
    data.calendar = {};
    Object.assign(p, {
      from,
      to: add(from, 7 * n - 1),
      rootTasks: [
        { id: "a", name: "待排", owner: "p2", start: "", days: 1, rate: 1 },
      ],
      features: [],
      marks: [],
      phases: [],
    });
    const phases = Array.from({ length: n }, (_, i) => ({
      id: "s" + i,
      name: "阶段" + i,
      date: add(from, 7 * i),
      color: 1,
    }));
    const overheads = phases.map(({ id, date }, i) => ({
      id: "o" + i,
      name: "值守" + i,
      owner: "p2",
      ...(mode === "phases"
        ? { mode, scope: "project", rates: { [id]: 0.1 } }
        : {
            mode: "rate",
            rate: 0.1,
            scope: mode,
            ...(mode === "phase"
              ? { phaseId: id }
              : { from: date, to: add(date, 6) }),
          }),
    }));
    data.projects = [
      p,
      { ...p, id: "q", name: "外部", rootTasks: [], phases, overheads },
    ];
    const saved = validate(data);
    const totals = Array.from(analyze(saved).cells, ([k, v]) => [
      k,
      v.used,
    ]).sort();
    assert.equal(totals.length, n * 5);
    reference ??= totals;
    assert.deepEqual(totals, reference);
    let scans = 0;
    const external = saved.projects[1];
    const input = {
      ...saved,
      projects: [
        saved.projects[0],
        {
          ...external,
          get phases() {
            scans++;
            return external.phases;
          },
        },
      ],
    };
    const board = createStudioBoard(input, input.projects[0], from);
    function compute(turns) {
      let curr = input;
      for (let i = 0; i < turns; i++)
        curr = run(curr, p.id, from, {
          kind: "move",
          ids: ["a"],
          start: add(from, i),
          refit: i > 0,
        });
      const plan = board(curr.projects[0]).model.items.get("a");
      assert.deepEqual(
        plan.slots.map((x) => x.load),
        [0.9, 0.1],
      );
      assert.equal(plan.start, add(from, turns - 1));
    }
    function measure(turns) {
      compute(turns);
      const values = [];
      for (let i = 0; i < 3; i++) {
        scans = 0;
        const t = process.threadCpuUsage();
        compute(turns);
        const { user, system } = process.threadCpuUsage(t);
        values.push((user + system) / 1000);
      }
      return [scans, values.sort((a, b) => a - b)[1]];
    }
    console.log({ n, mode, preview: measure(1), five: measure(5) });
  }
}
