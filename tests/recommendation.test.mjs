import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/domain/plan.ts";
import {
  assertPublishedChange,
  recommend,
  trial,
} from "../src/domain/scenarios.ts";
import { firmwarePlan, integrationPlan } from "./fixtures/coordination.mjs";

function score(result) {
  const { remaining, gap, delay, changes } = result;
  return { remaining, gap, delay, changed: changes.size };
}

function checkRecommendation(plan, strategy, manual, expected) {
  const { data, owner, ids, today, target, date } = plan;
  const before = structuredClone(plan);
  const model = analyze(data);
  const run = (order) => trial(data, model, owner, order, today, target, date);
  const witness = run(manual);
  assert.equal(witness.error, "");
  assert.deepEqual(score(witness), expected);
  assertPublishedChange(data, witness.data, today);

  const start = performance.now();
  const best = recommend(
    data,
    model,
    owner,
    ids,
    today,
    strategy,
    target,
    date,
  );
  const elapsed = performance.now() - start;
  // 留出并发测试的余量，防止意外枚举八项的全部排列。
  assert.ok(elapsed < 5000, "推荐耗时 " + Math.round(elapsed) + " ms");
  assert.deepEqual(plan, before);
  assert.deepEqual(model, analyze(data));
  assert.equal(best.error, "");
  assert.deepEqual(score(best), expected);
  assert.ok(best.ids.every((id) => ids.includes(id)));
  assert.ok([...best.changes.keys()].every((id) => ids.includes(id)));
  assertPublishedChange(data, best.data, today);
  // 界面只保存推荐的勾选顺序，重新试排也应得到同一方案。
  const replay = run(best.ids);
  assert.equal(replay.error, "");
  assert.deepEqual(replay.data, best.data);
  assert.deepEqual(score(replay), expected);
  return best;
}

for (const strategy of ["保交期", "少延期", "少调整"]) {
  test(
    "大组勾选四项，200 条其他成员的排期不应改变最优结果 · " + strategy,
    () => {
      const minimal = strategy === "少调整";
      for (const background of [0, 200]) {
        const plan = firmwarePlan({ background });
        const best = checkRecommendation(
          plan,
          strategy,
          minimal ? ["firmware"] : ["firmware", "driver"],
          minimal
            ? { remaining: 0, gap: 1, delay: 1, changed: 1 }
            : { remaining: 0, gap: 0, delay: 0, changed: 2 },
        );
        if (!minimal) {
          assert.equal(best.model.items.get(plan.target).end, plan.date);
          assert.deepEqual(
            new Set(best.changes.keys()),
            new Set(["firmware", "driver"]),
          );
        }
      }
    },
  );

  test("八项跨项目联调，保留样机看护和多条前置约束 · " + strategy, () => {
    const minimal = strategy === "少调整";
    const plan = integrationPlan();
    assert.equal(analyze(plan.data).conflicts.length, 4);
    checkRecommendation(
      plan,
      strategy,
      minimal ? ["firmware", "protocol"] : ["firmware", "driver", "protocol"],
      minimal
        ? { remaining: 0, gap: 0.8, delay: 1, changed: 2 }
        : { remaining: 0, gap: 0, delay: 0, changed: 3 },
    );
  });
}

test("锁定值守与看护超载、目标日仅余 0.8 人日时，仍解决其余四天冲突", () => {
  const plan = integrationPlan({ blocked: true });
  const best = checkRecommendation(
    plan,
    "保交期",
    ["firmware", "driver", "protocol"],
    { remaining: 1, gap: 0.8, delay: 0, changed: 3 },
  );
  assert.deepEqual(
    best.model.conflicts.map((c) => c.day),
    ["2027-01-18"],
  );
});

test("固件部分冻结且未选串口驱动，保留冻结日冲突，不为消除超载扩大调整范围", () => {
  const plan = integrationPlan();
  plan.data.projects[1].freezeUntil = "2027-01-05";
  plan.ids = plan.ids.filter((id) => id !== "driver");
  const best = checkRecommendation(plan, "少调整", ["firmware", "protocol"], {
    remaining: 1,
    gap: 0.8,
    delay: 1,
    changed: 2,
  });
  assert.deepEqual(
    best.model.conflicts.map((c) => c.day),
    ["2027-01-05"],
  );
});
