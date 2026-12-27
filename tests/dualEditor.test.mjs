import assert from "node:assert/strict";
import test from "node:test";
import {
  draftChanges,
  mergeDraft,
  restoreField,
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
