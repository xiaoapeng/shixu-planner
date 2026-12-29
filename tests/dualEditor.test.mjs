import assert from "node:assert/strict";
import test from "node:test";
import {
  draftChanges,
  mergeDraft,
  restoreField,
  scheduleChoice,
  applyNodeDraft,
  taskToSave,
} from "../src/ui/draft.ts";

const task = {
  id: "x",
  name: "联调",
  owner: "",
  start: "2027-03-01",
  days: 4,
  rate: 1,
};
const delivery = { repair: 1, testDays: 5, unit: "work", strategy: "parallel" };
const dual = { ...task, delivery };
test("准出后核对开发保护字段，保留测试和修复修改时沿用执行事实与释放记录", () => {
  const latest = {
    ...dual,
    delivery: {
      ...delivery,
      actual: "2027-03-03",
      freeDevelopment: "2027-03-04",
      repairing: true,
    },
  };
  for (const local of [
    task,
    { ...dual, start: "2027-03-02" },
    { ...dual, days: 5 },
    { ...dual, rate: 0.5 },
    { ...dual, profile: [0.5] },
    { ...dual, delivery: { ...delivery, repair: 2 } },
  ])
    assert.equal(scheduleChoice(latest, local, false).keep, undefined);
  const local = {
    ...dual,
    name: "已核对",
    days: 5,
    delivery: { ...delivery, repair: 2, testDays: 6 },
  };
  assert.deepEqual(scheduleChoice(latest, local, false).keep, {
    ...local,
    delivery: { ...latest.delivery, repair: 2, testDays: 6 },
  });
  const delivered = {
    ...dual,
    actual: "2027-03-09",
    delivery: { ...delivery, actual: "2027-03-03", freeRepair: "2027-03-10" },
  };
  const kept = scheduleChoice(delivered, local, false).keep;
  assert.equal(kept.actual, delivered.actual);
  assert.equal(kept.delivery.freeRepair, delivered.delivery.freeRepair);
  const withdrawn = scheduleChoice(dual, latest, false).keep;
  assert.equal(withdrawn.delivery.actual, undefined);
  assert.equal(withdrawn.delivery.freeDevelopment, undefined);
  const single = scheduleChoice(
    task,
    {
      ...latest,
      name: "调长验收周期",
      delivery: {
        ...latest.delivery,
        testDays: 8,
        strategy: "custom",
        profile: [0, 1],
      },
    },
    false,
  );
  assert.deepEqual(single.keep.delivery, {
    ...delivery,
    testDays: 8,
    strategy: "custom",
    profile: [0, 1],
  });
  assert.equal(single.keep.name, "调长验收周期");
  assert.equal(
    scheduleChoice({ ...task, actual: "2027-03-10" }, latest, false).keep,
    undefined,
  );
});
test("双阶段 · 草稿和双阶段工作流并发调整应提示，改名可自动合并", () => {
  assert.deepEqual(draftChanges(task, dual), ["schedule"]);
  assert.deepEqual(draftChanges(dual, structuredClone(dual)), []);
  const release = { ...dual, delivery: { ...delivery, actual: "2027-03-03" } };
  const renamed = mergeDraft(dual, { ...dual, name: "车机" }, release);
  assert.equal(renamed.draft.delivery.actual, "2027-03-03");
  assert.deepEqual(renamed.conflicts, []);
  const changed = mergeDraft(dual, { ...dual, days: 5 }, release);
  assert.deepEqual(changed.conflicts, ["schedule"]);
  assert.deepEqual(restoreField(changed.draft, release, "schedule"), release);
  assert.deepEqual(restoreField(dual, task, "schedule"), task);
});
test("双阶段 · 保存预留不会重复计人力，改为单阶段可清除交付设置", () => {
  const project = {
    id: "p",
    name: "项目",
    features: [],
    rootTasks: [{ ...task }],
  };
  const save = (draft) =>
    applyNodeDraft(project, draft, { original: "", parent: "", tree: true });
  save(dual);
  assert.deepEqual(project.rootTasks[0].delivery, delivery);
  assert.equal(project.rootTasks[0].days, 4);
  save(task);
  assert.equal(project.rootTasks[0].delivery, undefined);
});
test("双阶段 · 开发投入曲线只保留到开发准出为止", () => {
  const saved = taskToSave(
    { ...dual, profile: [0.5, 1, 1, 0.5, 1] },
    task,
    task.start,
  );
  assert.deepEqual(saved.profile, [0.5, 1, 1, 0.5]);
});
import {
  defaultDelivery,
  initialRepairs,
  deliveryWarning,
} from "../src/ui/deliveryDraft.ts";
test("双阶段 · 无日期的修复波形平摊到分，手调超出预留会阻止保存", () => {
  const d = defaultDelivery(10.05);
  assert.equal(d.repair, 2.01);
  const unplanned = { ...task, start: "", days: 10.05, delivery: d };
  const profile = initialRepairs(unplanned, {});
  assert.equal(profile.length, 5);
  const custom = {
    ...unplanned,
    delivery: { ...d, strategy: "custom", profile },
  };
  assert.equal(deliveryWarning(custom), "");
  assert.match(deliveryWarning({ ...custom, days: 2.01 }), /开发投入/);
  profile[0] += 0.12;
  assert.match(deliveryWarning(custom), /超出 0.12 人日/);
});

import { balanceRepairs, evenRepairs } from "../src/ui/deliveryDraft.ts";
test("调平只调整其他有投入的工作日，保留选中值和暂停，按分精确补足或扣回", () => {
  const edited = [0.4, 0.2, 0, 0.2, 0.2, 0.2];
  assert.deepEqual(
    balanceRepairs(edited, 1, 0),
    [0.4, 0.15, 0, 0.15, 0.15, 0.15],
  );
  assert.deepEqual(edited, [0.4, 0.2, 0, 0.2, 0.2, 0.2]);
  assert.deepEqual(balanceRepairs([0, 0.99, 0.21, 0], 1.5, 0), [0, 1, 0.5, 0]);
  assert.deepEqual(balanceRepairs([0.65, 0.3, 0.05], 0.5, 1), [0.2, 0.3, 0]);
  assert.equal(balanceRepairs([0.6, 0.2], 0.5, 0), null);
  assert.deepEqual(balanceRepairs([0, 1], 1.25, 0), [0, 1, 0.25]);
  assert.equal(balanceRepairs(Array(3600).fill(0), 0.5, 0), null);
});
test("均摊与已有的修复算法一致，按需要补天，保留零预留和百分之一人日精度", () => {
  assert.deepEqual(evenRepairs(1, 3), [0.33, 0.34, 0.33]);
  assert.deepEqual(evenRepairs(0, 2), [0, 0]);
  assert.deepEqual(evenRepairs(2.01, 1), [0.67, 0.67, 0.67]);
  for (const n of [1, 7, 23, 3600]) {
    const profile = evenRepairs(1.13, n);
    for (const amount of [0, 0.45, 1]) {
      profile[0] = amount;
      const next = balanceRepairs(profile, 1.13, 0);
      assert.equal(next[0], amount);
      assert.ok(next.every((v) => v >= 0 && v <= 1));
      assert.equal(
        next.reduce((sum, v) => sum + Math.round(v * 100), 0),
        113,
      );
    }
  }
});
