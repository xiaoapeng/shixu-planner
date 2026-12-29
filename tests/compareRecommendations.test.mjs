import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/domain/plan.ts";
import {
  compareRecommendations,
  trial,
  assertPublishedChange,
} from "../src/domain/scenarios.ts";
import { firmwarePlan, integrationPlan } from "./fixtures/coordination.mjs";

for (const linked of [undefined, {}]) {
  test(
    "自动比较三种策略并重放核对，固定项不可移动 · " +
      (linked ? "联动" : "独立"),
    () => {
      const { data, owner, ids, today, target, date } = integrationPlan({
        blocked: true,
      });
      const m = analyze(data);
      const results = compareRecommendations(
        data,
        m,
        owner,
        ids,
        today,
        linked,
        target,
        date,
      );
      assert.deepEqual(
        results.map((r) => r.mode),
        ["保交期", "少延期", "少调整"],
      );
      for (const r of results) {
        assert.equal(r.error, "");
        assert.equal(r.remaining, 1);
        assert.equal(r.group, 1);
        assert.equal(r.exhaustive, false);
        const replay = trial(
          data,
          m,
          owner,
          r.ids,
          today,
          target,
          date,
          linked,
        );
        assert.deepEqual(
          [r.delay, r.changes, r.gap, r.misses],
          [replay.delay, replay.changes.size, replay.gap, replay.breaches],
        );
        assertPublishedChange(data, replay.data, today);
      }
    },
  );
}
test("大组四项搜索不降级，不接受重复或失效选择", () => {
  const { data, owner, ids, today, target, date } = firmwarePlan({
    background: 200,
  });
  const m = analyze(data);
  const run = (list) =>
    compareRecommendations(
      data,
      m,
      owner,
      list,
      today,
      undefined,
      target,
      date,
    );
  assert.ok(run(ids).every((r) => r.exhaustive && r.examined === 64));
  for (const bad of [
    [...ids, "deleted"],
    [...ids, ids[0]],
    ["case0", ...ids],
  ]) {
    assert.ok(run(bad).every((r) => r.error && !r.changes));
  }
});

test("联动时不因锁定下游占满重放次数而错过可以独立解决的顺序", () => {
  const { data, owner, today } = firmwarePlan();
  const ids = ["a", "b", "c", "d", "e"];
  data.projects[0].rootTasks = ids.map((id) => ({
    id,
    name: id,
    owner,
    start: today,
    days: 1,
    rate: 1,
  }));
  data.projects[1].rootTasks = ["d", "b", "e", "c", "a"].map((id, i) => ({
    id: "s" + id,
    name: "验收" + id,
    owner: "xu",
    start: "2027-01-" + ["05", "06", "07", "08", "11"][i],
    days: 1,
    rate: 1,
    locked: true,
    predecessors: [{ id, lag: 0 }],
  }));
  const m = analyze(data);
  for (const r of compareRecommendations(
    data,
    m,
    owner,
    ids,
    today,
    {},
    "",
    "",
  )) {
    assert.equal(r.error, "");
    assert.deepEqual([r.remaining, r.delay], [0, 10]);
    assertPublishedChange(
      data,
      trial(data, m, owner, r.ids, today, "", "", {}).data,
      today,
    );
  }
});

test("同样剩一天超载时，优先释放更多人日，不能只移动无关任务", () => {
  const { data, owner, today } = firmwarePlan();
  data.projects[0].rootTasks = ["a", "b", "c", "d"].map((id, i) => ({
    id,
    name: id,
    owner,
    start: today,
    days: i === 0 ? 0.2 : 0.9,
    rate: 1,
    locked: i > 1,
  }));
  data.projects[1].rootTasks = [];
  const m = analyze(data);
  for (const r of compareRecommendations(
    data,
    m,
    owner,
    ["a", "b"],
    today,
    undefined,
    "",
    "",
  )) {
    assert.equal(r.remaining, 1);
    assert.equal(r.excess, 0.8);
    assert.equal(r.changes, 2);
    const replay = trial(data, m, owner, r.ids, today);
    assert.equal(replay.model.conflicts[0].used, 1.8);
    assertPublishedChange(data, replay.data, today);
  }
});
