import assert from "node:assert/strict";
import test from "node:test";
import { analyze, schedule } from "../src/domain/plan.ts";
import {
  changeStudioEffort,
  studioRemaining,
  withStudioEffort,
} from "../src/domain/studioCapacity.ts";
import { taskToSave } from "../src/ui/draft.ts";

const today = "2027-01-04";
const next = "2027-01-05";
const task = (id) => ({
  id,
  name: id,
  owner: "p",
  start: today,
  rate: 1,
  days: 1,
});
function fixture(fields = {}) {
  return {
    calendar: {},
    people: [{ id: "p", name: "周宁", rate: 1, windows: [] }],
    projects: [
      {
        id: "project",
        name: "项目",
        from: today,
        to: "2027-01-31",
        marks: [],
        phases: [],
        features: [],
        rootTasks: [{ ...task("a"), ...fields }],
      },
    ],
  };
}
const adjust = (data, days) =>
  changeStudioEffort(data, "project", "a", days, today);
const first = (data) => data.projects[0].rootTasks[0];

test("普通编辑、沉浸预览和应用共用工作量裁切规则，不残留空曲线", () => {
  for (const fields of [
    {},
    { profile: [null, 0.2] },
    { profile: [0.25, null, 0.3] },
  ]) {
    const data = fixture(fields);
    const task = first(data);
    assert.equal(withStudioEffort(task, task.days), task);
    const preview = withStudioEffort(task, 0.5);
    const saved = taskToSave({ ...task, days: 0.5 }, task, task.start);
    assert.deepEqual(preview, saved);
    assert.deepEqual(preview, first(adjust(data, 0.5)));
    if (!preview.profile)
      assert.equal(Object.hasOwn(preview, "profile"), false);
    assert.deepEqual(data, fixture(fields));
  }
});

test("组内只调整指定工作量，保留逐日曲线，跨项目占用直接反映在余量", () => {
  const data = fixture({
    start: "2027-01-03",
    rate: 0.5,
    profile: [0, 0.25, null, 0.35],
  });
  const project = data.projects[0];
  const a = project.rootTasks.pop();
  project.features.push({ id: "group", name: "特性", tasks: [a] });
  project.rootTasks.push({ ...task("b"), start: "2027-01-15" });
  project.studio = { order: ["a", "b"], batches: [["a", "b"]], fixed: [] };
  data.projects.push({
    ...fixture().projects[0],
    id: "other",
    rootTasks: [{ ...task("c"), start: "2027-01-08", days: 0.75 }],
  });
  const before = structuredClone(data);
  const smaller = adjust(data, 0.3);
  const model = analyze(smaller);
  assert.deepEqual(model.items.get("a").slots, [
    { day: next, load: 0.25 },
    { day: "2027-01-06", load: 0.05 },
  ]);
  assert.deepEqual(smaller.projects[0].features[0].tasks[0].profile, [0, 0.25]);
  const larger = adjust(data, 1.6);
  const expanded = analyze(larger);
  assert.deepEqual(expanded.items.get("a").slots, [
    { day: next, load: 0.25 },
    { day: "2027-01-06", load: 0.5 },
    { day: "2027-01-07", load: 0.35 },
    { day: "2027-01-08", load: 0.5 },
  ]);
  assert.equal(
    studioRemaining(expanded, "p", "2027-01-08", data.calendar),
    -0.25,
  );
  assert.deepEqual(larger.projects[0].features[0].tasks[0], {
    ...a,
    days: 1.6,
  });
  assert.deepEqual(larger.projects[0].studio, project.studio);
  assert.equal(first(larger), first(data));
  assert.equal(larger.projects[1], data.projects[1]);
  assert.equal(adjust(larger, 1.6), larger);
  assert.deepEqual(data, before);
});

test("双阶段保留修复预留和波形，开发至少 0.01 人日", () => {
  const data = fixture({
    delivery: {
      repair: 0.2,
      testDays: 2,
      unit: "work",
      strategy: "custom",
      profile: [0, 0.2],
    },
  });
  for (const value of [0.01, 0.19, 0.2])
    assert.throws(() => adjust(data, value), /修复预留/);
  for (const [days, release, end] of [
    [0.21, today, "2027-01-06"],
    [1.21, next, "2027-01-07"],
  ]) {
    const changed = first(adjust(data, days));
    assert.deepEqual(changed, { ...first(data), days });
    const plan = schedule(changed, data.calendar);
    assert.equal(plan.release, release);
    assert.equal(plan.end, end);
    assert.deepEqual(plan.repairSlots, [{ day: end, load: 0.2 }]);
  }
  first(data).profile = [0, 0.5, 0.25];
  const shortened = first(adjust(data, 0.7));
  assert.deepEqual(shortened.profile, [0, 0.5]);
  assert.deepEqual(shortened.delivery, first(data).delivery);
  assert.equal(schedule(shortened, data.calendar).release, next);
});

test("未排项可改量，不替用户分人或排期，校验数值、工期和日期上限", () => {
  const data = fixture({ owner: "", start: "" });
  for (const value of [
    undefined,
    null,
    "",
    "0.2",
    NaN,
    Infinity,
    -1,
    0,
    0.001,
    1.001,
    3000.01,
  ])
    assert.throws(() => adjust(data, value), /工作量/);
  for (const value of [0.01, 0.29, 3000])
    assert.deepEqual(first(adjust(data, value)), {
      ...first(data),
      days: value,
    });
  first(data).rate = 0.01;
  assert.equal(first(adjust(data, 36)).days, 36);
  assert.throws(() => adjust(data, 36.01), /3600/);
  const late = fixture({ start: "2099-12-31", days: 0.5 });
  assert.equal(first(adjust(late, 1)).days, 1);
  assert.throws(() => adjust(late, 1.01), /日期|2099/);
  assert.equal(first(late).days, 0.5);
});

test("改量继承沉浸排期的原项保护和项目范围，不覆盖固定投入", () => {
  for (const [fields, reason] of [
    [{ locked: true }, /锁定/],
    [{ actual: today }, /已完成/],
    [
      {
        delivery: {
          actual: today,
          repair: 0,
          testDays: 1,
          unit: "work",
          strategy: "parallel",
        },
      },
      /已开发准出/,
    ],
    [{ start: "2027-01-01" }, /历史/],
    [{ mode: "unknown", days: 0, start: "" }, /待估算/],
    [{ mode: "event", days: 0 }, /事件/],
    [{ mode: "wait", days: 0, waitDays: 2, waitUnit: "work" }, /等待/],
  ])
    assert.throws(() => adjust(fixture(fields), 2), reason);
  const data = fixture();
  assert.throws(() => changeStudioEffort(data, "other", "a", 2, today), /项目/);
  assert.throws(
    () => changeStudioEffort(data, "project", "other", 2, today),
    /执行项/,
  );
  const project = data.projects[0];
  project.freezeUntil = today;
  assert.throws(() => adjust(data, 2), /冻结/);
  delete project.freezeUntil;
  project.studio = {
    order: ["a"],
    batches: [],
    fixed: [{ id: "a", from: today, to: today, rate: 1 }],
  };
  assert.throws(() => adjust(data, 2), /固定投入/);
  assert.equal(first(data).days, 1);
});
