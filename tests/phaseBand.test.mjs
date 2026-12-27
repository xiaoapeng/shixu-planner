import test from "node:test";
import assert from "node:assert/strict";
import {
  phaseBand,
  selectPhase,
  phaseRangeProblem,
} from "../src/domain/phaseBand.ts";
import { sample } from "../src/domain/sample.ts";
import { dependencyGraph } from "../src/domain/relations.ts";
import { groupRisks } from "../src/domain/dependencies.ts";
const data = sample();
const p = data.projects[0];
const [a, b, c, d] = p.phases.map((x) => x.id);
const nodes = dependencyGraph(data.projects).sources;
const task = {
  ...p.features[0].tasks[1],
  predecessors: [{ id: "bt0", type: "SS", lag: 1 }],
  milestoneId: "alpham0",
};
const pick = (t, id, replace = false) => selectPhase(t, nodes, id, replace);
const ids = (t) => phaseBand(t, nodes).selected;
test("阶段图按日期双向选相邻两段，再点缩短；跳选或第三段重新开始，清除不影响特性前置和里程碑", () => {
  const single = pick(task, b);
  assert.deepEqual(ids(single), [b]);
  assert.equal(single.phaseDeadline.advance, 0);
  const pair = pick(single, a);
  assert.deepEqual(ids(pair), [a, b]);
  assert.deepEqual(pair.predecessors, [
    ...task.predecessors,
    { id: a, type: "SS", lag: 0 },
  ]);
  assert.deepEqual(pair.phaseDeadline, { id: b, advance: 0 });
  assert.deepEqual(ids(pick(pair, b)), [a]);
  assert.deepEqual(ids(pick(pair, a)), [b]);
  assert.deepEqual(ids(pick(pair, c)), [c]);
  assert.deepEqual(ids(pick(single, d)), [d]);
  assert.deepEqual(ids(pick(single, c)), [b, c]);
  assert.deepEqual(ids(pick(single, b)), []);
  const cleared = pick(pair, "");
  assert.deepEqual(cleared.predecessors, task.predecessors);
  assert.equal(cleared.milestoneId, task.milestoneId);
  assert.equal(cleared.phaseDeadline, undefined);
  assert.deepEqual(ids(task), []);
});
test("跨项目、特殊阶段条件和历史数据不会被静默替换，提前量沿用", () => {
  const old = {
    ...task,
    predecessors: [
      ...task.predecessors,
      { id: a, lag: 2 },
      { id: b, type: "SF", lag: 1 },
    ],
    phaseDeadline: { id: d, advance: 2 },
  };
  assert.equal(phaseBand(old, nodes).custom, true);
  assert.throws(() => pick(old, c), /确认/);
  assert.throws(() => pick(old, ""), /确认/);
  const next = pick(old, c, true);
  assert.equal(next.phaseDeadline.advance, 2);
  assert.deepEqual(next.predecessors, [
    ...task.predecessors,
    { id: c, type: "SS", lag: 0 },
  ]);
  assert.deepEqual(ids(pick(next, "betas1")), ["betas1"]);
  assert.throws(() => pick(task, "bt0"), /阶段/);
  assert.equal(
    phaseBand({ ...task, phaseDeadline: old.phaseDeadline }, nodes).custom,
    true,
  );
  assert.equal(
    phaseBand({ ...pick(task, a), phaseDeadline: old.phaseDeadline }, nodes)
      .custom,
    true,
  );
});
test("汇总阶段图沿用开工、截止和继承算法，阶段顺序按日期计算", () => {
  const copy = sample(),
    q = copy.projects[0];
  q.phases.reverse();
  q.features[0] = selectPhase(
    pick(q.features[0], c),
    dependencyGraph(copy.projects).sources,
    b,
  );
  const risk = groupRisks(copy).get("at0");
  assert.equal(risk.deadlines[0].date, "2027-01-24");
  assert.equal(risk.minStart, "2027-01-09");
});

import { mergeDraft, restoreField } from "../src/ui/draft.ts";
test("并发修改阶段两端必须选择一整段，不能拼成从未选过的第三种范围；另一人增加特性前置可合并", () => {
  const phases = new Set([a, b, c, d]);
  const base = pick(task, b),
    left = pick(base, a),
    right = pick(base, c);
  const conflict = mergeDraft(base, left, right, [], phases);
  assert.deepEqual(conflict.conflicts, ["phaseDeadline"]);
  assert.deepEqual(ids(conflict.draft), [a, b]);
  assert.deepEqual(
    ids(restoreField(conflict.draft, right, "phaseDeadline", phases)),
    [b, c],
  );
  const feature = { id: "dt0", type: "FS", lag: 2 };
  const latest = { ...base, predecessors: [...base.predecessors, feature] };
  const merged = mergeDraft(base, left, latest, [], phases);
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(ids(merged.draft), [a, b]);
  assert.ok(merged.draft.predecessors.some((e) => e.id === feature.id));
});
test("开工后移不影响选中状态，扩展、缩短与调休后沿用两端工作日", () => {
  const copy = sample();
  const t = pick(copy.projects[0].features[0].tasks[0], a);
  t.predecessors[0].lag = 2;
  t.phaseDeadline.advance = 1;
  assert.deepEqual(ids(t), [a]);
  const pair = pick(t, b);
  assert.deepEqual(ids(pair), [a, b]);
  assert.equal(pair.predecessors[0].lag, 2);
  assert.equal(pair.phaseDeadline.advance, 1);
  copy.projects[0].features[0].tasks[0] = pair;
  copy.calendar["2027-01-05"] = false;
  copy.calendar["2027-01-16"] = true;
  const r = groupRisks(copy).get(t.id);
  assert.equal(r.minStart, "2027-01-07");
  assert.equal(r.deadlines[0].date, "2027-01-16");
  assert.equal(pick(pair, a).predecessors[0].lag, 2);
});
test("首段后移和末段提前不能消除全部可选日期，原有风险不影响仅修改名称", () => {
  const one = pick(task, a);
  const sameDay = {
    ...one,
    predecessors: [...task.predecessors, { id: a, type: "SS", lag: 3 }],
    phaseDeadline: { id: a, advance: 1 },
  };
  assert.equal(phaseRangeProblem(task, sameDay, data), "");
  const impossible = { ...sameDay, phaseDeadline: { id: a, advance: 2 } };
  assert.match(
    phaseRangeProblem(sameDay, impossible, data),
    /最早开工.*晚于.*最晚交付/,
  );
  assert.equal(
    phaseRangeProblem(impossible, { ...impossible, name: "改名" }, data),
    "",
  );
});

test("移入新上级前校验继承的最早开工，汇总和跨项目阶段按最终有效范围判断", () => {
  const copy = sample();
  const parent = copy.projects[0].features[1];
  parent.predecessors = [{ id: "betas1", type: "SS", lag: 1 }];
  const one = pick(task, a);
  assert.match(
    phaseRangeProblem(one, one, copy, parent.id),
    /最早开工 2027-01-11.*最晚交付 2027-01-08/,
  );
});
