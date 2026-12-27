import assert from "node:assert/strict";
import test from "node:test";
import { dependencyGraph } from "../src/domain/relations.ts";
import {
  groupRisks,
  dependencyWarnings,
  previewCascade,
  reviewCascade,
} from "../src/domain/dependencies.ts";
import { splitNode } from "../src/domain/tree.ts";
import { makeLeaf } from "../src/domain/treeActions.ts";
import { gapReport } from "../src/domain/gapReport.ts";
import { analyze } from "../src/domain/plan.ts";
const d = (n) => "2027-01-" + String(n).padStart(2, "0");
function setup() {
  const t = { id: "a", name: "验收", start: d(7), rate: 1, days: 2, owner: "" };
  const feature = {
    id: "root",
    name: "主线",
    tasks: [t],
    color: 0,
    phaseDeadline: { id: "design", advance: 0 },
  };
  const p = {
    id: "p",
    name: "项目甲",
    from: d(4),
    to: d(29),
    marks: [],
    phases: [],
    features: [feature],
  };
  const q = {
    ...p,
    id: "q",
    name: "项目乙",
    features: [],
    phases: [
      { id: "design", date: d(4), color: 1, name: "设计" },
      { id: "test", date: d(9), color: 2, name: "测试" },
    ],
  };
  const data = { people: [], calendar: {}, projects: [p, q] };
  return { data, p, q, t, feature };
}
test("阶段截止是完成上限，可与同一阶段 SS 并用，继承、本人及跨项目日历按最早者生效", () => {
  const { data, t, feature } = setup();
  feature.predecessors = [{ type: "SS", id: "design", lag: 0 }];
  t.phaseDeadline = { id: "test", advance: 1 };
  const r = groupRisks(data).get("a");
  assert.equal(r.minStart, d(4));
  assert.equal(r.latest, d(8));
  assert.equal(r.deadlines[0].date, d(8));
  assert.equal(r.deadlines[1].date, d(28));
  assert.equal(gapReport({ data }, analyze(data)).total.noCommitment, 0);
  feature.phaseDeadline.advance = 1;
  data.calendar[d(7)] = false;
  assert.equal(groupRisks(data).get("a").deadlines[0].date, d(6));
});
test("手动改期或跨项目收紧阶段只提示新增或加重的逾期，阶段结束当天可交付", () => {
  const { data, t, q } = setup();
  const saved = structuredClone(data);
  assert.deepEqual(dependencyWarnings(saved, data), []);
  t.start = d(8);
  const warning = dependencyWarnings(saved, data).join("");
  assert.match(warning, /阶段截止/);
  assert.match(warning, /2027-01-08/);
  assert.match(warning, /2027-01-11/);
  assert.match(warning, /1 个工作日/);
  assert.deepEqual(dependencyWarnings(structuredClone(data), data), []);
  const late = structuredClone(data);
  q.phases[1].date = d(8);
  assert.match(dependencyWarnings(late, data).join(""), /项目乙.*设计/);
  q.phases.shift();
  assert.throws(() => dependencyGraph(data.projects), /阶段截止/);
});
test("自动顺延不得突破阶段截止，手动保留超期修改可独立确认", () => {
  const { data, t, p } = setup();
  const opts = { today: d(4), edit: true, delay: 1, root: t.id, avoid: true };
  const preview = previewCascade(data, p, opts);
  assert.equal(preview.changes.size, 0);
  assert.match(preview.rows.get(t.id).blocked, /阶段截止/);
  const before = structuredClone(data);
  t.predecessors = [{ type: "FS", lag: 0, id: "design" }];
  const review = reviewCascade(before, data, d(4), true);
  assert.equal(review.changes.size, 0);
  assert.match(review.rows.get(t.id).blocked, /阶段截止/);
});
test("叶子转汇总保留阶段截止，合并不得丢失冲突的截止关系", () => {
  const { p, t, data } = setup();
  t.phaseDeadline = { id: "test", advance: 2 };
  splitNode(p, t.id, "leaf");
  const summary = p.features.find((f) => f.id === t.id);
  assert.equal(summary.phaseDeadline.id, "test");
  assert.equal(summary.tasks[0].phaseDeadline, undefined);
  summary.tasks[0].phaseDeadline = { id: "design", advance: 0 };
  assert.throws(() => makeLeaf(p, t.id, 1, data.projects), /阶段截止/);
});
test("仅因避开人力冲突而超期时，指出等待原因，允许按原容量冲突方案在截止当天交付", () => {
  const { data, t, feature } = setup();
  data.people.push({ id: "dev", name: "小林", rate: 1, windows: [] });
  const up = { ...t, id: "up", name: "前置", start: d(4), days: 1 };
  const busy = { ...up, id: "busy", name: "联调", owner: "dev", start: d(6) };
  t.days = 1;
  t.start = d(5);
  t.owner = "dev";
  t.predecessors = [{ id: up.id, lag: 0, type: "FS" }];
  feature.phaseDeadline.advance = 2;
  feature.tasks = [up, t, busy];
  const before = structuredClone(data);
  up.start = d(5);
  const avoid = reviewCascade(before, data, d(4), true);
  const row = avoid.rows.get(t.id);
  assert.equal(avoid.changes.size, 0);
  assert.equal(row.resourceDays, 1);
  assert.match(row.blocked, /人力冲突.*阶段截止/);
  assert.equal(
    reviewCascade(before, data, d(4), false).changes.get(t.id),
    d(6),
  );
});

test("仅给未排期项设置有效阶段无需确认风险，真实缺失前置、移除已有日期和超期仍须核对", () => {
  const { data, t, feature } = setup();
  delete feature.phaseDeadline;
  t.start = "";
  const before = structuredClone(data);
  t.predecessors = [{ id: "design", type: "SS", lag: 1 }];
  t.phaseDeadline = { id: "design", advance: 1 };
  assert.deepEqual(dependencyWarnings(before, data), []);
  assert.equal(
    reviewCascade(before, data, d(4), true).rows.get(t.id).inScope,
    false,
  );
  const started = structuredClone(data);
  started.projects[0].features[0].tasks[0].start = d(5);
  assert.match(dependencyWarnings(started, data).join(), /排期不完整/);
  t.start = d(7);
  assert.match(dependencyWarnings(before, data).join(), /超期/);
  t.start = "";
  feature.tasks.push({
    ...t,
    id: "another",
    name: "前置项",
    predecessors: undefined,
  });
  t.predecessors.push({ id: "another", lag: 0 });
  assert.match(dependencyWarnings(before, data).join(), /前置项/);
});
