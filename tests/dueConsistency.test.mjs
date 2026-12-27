import test from "node:test";
import assert from "node:assert/strict";
import { sample } from "../src/domain/sample.ts";
import { analyze, deliveryDates } from "../src/domain/plan.ts";
import { deriveBaseline, withBaseline } from "../src/domain/baselines.ts";
import { personalWork } from "../src/domain/myTasks.ts";
import { changesForPerson } from "../src/domain/execution.ts";
import { scheduleRow } from "../src/domain/scheduleFilters.ts";
import { reviewProject } from "../src/domain/retrospective.ts";
import { delivery, varianceLabel } from "../src/domain/timeline.ts";
import { groupRisks } from "../src/domain/dependencies.ts";

function fixture() {
  const old = sample(),
    p = old.projects[0];
  old.projects = [p];
  p.features = [];
  p.marks = [{ id: "gate", name: "里程碑", date: "2024-03-06", color: 0 }];
  p.from = "2024-03-01";
  p.to = "2024-03-08";
  p.rootTasks = [
    {
      id: "a",
      owner: "p2",
      name: "开发",
      days: 2,
      start: "2024-03-04",
      rate: 1,
      milestoneId: "gate",
      delivery: { testDays: 1, repair: 1, unit: "work", strategy: "parallel" },
    },
  ];
  old.calendar = {};
  const data = structuredClone(old),
    project = data.projects[0];
  project.review = { original: 1 };
  const task = project.rootTasks[0];
  function results(today) {
    const base = deriveBaseline(old, project, 1);
    const model = analyze(data);
    const item = model.items.get("a");
    const timeline = delivery(
      [withBaseline(item, base)],
      false,
      today,
      base.calendar,
    );
    const mine = personalWork(data, model, task.owner, [], today, {
      alpha: { original: base },
    });
    const review = reviewProject(data, project.id, [], old);
    return { timeline, mine, review, item };
  }
  return { old, data, task, results };
}

test("实际准出推迟后，个人任务、时间轴、筛选、依赖和复盘共享完整交付预测，原排期不变", () => {
  const { old, data, task, results } = fixture();
  const today = "2024-03-12";
  task.delivery.actual = today;
  const { timeline, mine, review, item } = results(today);
  assert.equal(item.end, "2024-03-05");
  assert.equal(mine.即将到期[0]?.item.task.id, task.id);
  assert.deepEqual(
    mine.全部[0].risks.sort(),
    ["晚于基线", "超周期", "超出里程碑"].sort(),
  );
  assert.ok(
    !scheduleRow(item, today, false, undefined, false).flags.includes("已逾期"),
  );
  assert.ok(
    scheduleRow(item, "2024-03-13", false, undefined, false).flags.includes(
      "已逾期",
    ),
  );
  assert.equal(timeline.due, today);
  assert.equal(timeline.label, "超周期");
  assert.equal(timeline.delta, 5);
  assert.equal(review.rows[0].delivery.forecast, today);
  assert.equal(review.rows[0].delivery.delta, timeline.delta);
  assert.equal(groupRisks(data).get(task.id).due, today);
  const state = (d) => ({
    id: "demo",
    me: { id: "me" },
    work: { person: task.owner },
    data: d,
  });
  assert.match(
    changesForPerson(state(old), state(data))[0],
    /交期 2024-03-05 → 2024-03-12/,
  );
  task.actual = "2024-03-14";
  const completed = results("2024-03-15");
  assert.equal(completed.timeline.due, task.actual);
  assert.equal(completed.review.rows[0].delivery.delta, 7);
  assert.equal(completed.mine.风险.length, 0);
});

test("交期跨过休息日时标明日期差异，工作日延期按快照日历计算，里程碑仍按自然日", () => {
  const { old, data, task, results } = fixture();
  const initial = old.projects[0].rootTasks[0];
  delete initial.delivery;
  delete task.delivery;
  initial.days = task.days = 1;
  initial.start = "2024-03-08";
  task.start = "2024-03-09";
  data.calendar[task.start] = true;
  const { timeline, mine, review } = results("2024-03-08");
  assert.equal(timeline.delta, 0);
  assert.match(varianceLabel(timeline), /日期较晚.*相差 0 工作日/);
  assert.equal(review.eta.delta, 0);
  assert.equal(review.deliveryDelta, null);
  assert.match(varianceLabel(review.eta), /日期较晚.*相差 0 工作日/);
  data.projects[0].review.actual = task.start;
  assert.equal(results("2024-03-09").review.deliveryDelta, 0);
  assert.equal(review.late, 0);
  assert.equal(review.compared, 1);
  assert.ok(mine.风险[0].risks.includes("超出里程碑"));
  assert.ok(mine.风险[0].risks.some((x) => /晚于基线.*相差 0 工作日/.test(x)));
  old.calendar[task.start] = true;
  const makeup = results("2024-03-08");
  assert.equal(makeup.review.late, 1);
  assert.equal(makeup.timeline.delta, 1);
  assert.ok(makeup.mine.风险[0].risks.includes("晚于基线"));
  assert.match(
    varianceLabel(deliveryDates([makeup.item], {}, "2024-03-10")),
    /日期较早.*相差 0 工作日/,
  );
});
