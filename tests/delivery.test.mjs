import test from "node:test";
import assert from "node:assert/strict";
import { delivery } from "../src/domain/timeline.ts";
import * as plan from "../src/domain/plan.ts";
import { sample } from "../src/domain/sample.ts";

test("交期偏差按组日历计算，排除较早日，补班计入，休息日可相差零工作日", () => {
  const cal = { "2027-01-11": false, "2027-01-09": true };
  assert.equal(plan.workdayDelta("2027-01-08", "2027-01-12", cal), 2);
  assert.equal(plan.workdayDelta("2027-01-12", "2027-01-08", cal), -2);
  assert.equal(plan.workdayDelta("2027-01-10", "2027-01-08", {}), 0);
  assert.equal(plan.workdayDelta("2027-01-01", "2027-01-01", cal), 0);
  assert.equal(plan.workdayDelta("2026-12-25", "2027-01-12", cal), 12);
});
test("工作日区间索引含首尾两天，错开的固定投入跨闰日、调休时与逐日结果一致", () => {
  const calendar = {
    "2028-03-04": true,
    "2028-03-01": false,
    "2028-02-29": false,
    "2028-02-26": true,
  };
  const count = plan.workdayCounter(calendar);
  const dates = Array.from({ length: 21 }, (_, i) => plan.add("2028-02-20", i));
  for (const [i, from] of dates.entries()) {
    let days = 0;
    for (const to of dates.slice(i)) {
      days += Number(plan.work(to, calendar));
      assert.equal(count(from, to), days);
      assert.equal(
        count(from, to) - Number(plan.work(from, calendar)),
        plan.workdayDelta(from, to, calendar),
      );
    }
  }
});
test("批量统计固定区间只读取覆盖到的日历日期，错开的长区间共用重叠部分", () => {
  const dates = Array.from({ length: 1610 }, (_, i) =>
    plan.add("2027-01-01", i),
  );
  const calendar = Object.fromEntries(dates.map((d, i) => [d, i % 3 !== 0]));
  const reads = new Map();
  const count = plan.workdayCounter(
    new Proxy(calendar, {
      get(target, day) {
        reads.set(day, (reads.get(day) ?? 0) + 1);
        return target[day];
      },
    }),
  );
  assert.equal(count(dates.at(-3), dates.at(-1)), 2);
  assert.equal(count(dates[0], dates[2]), 2);
  assert.equal(reads.size, 6);
  for (let i = 4; i < 104; i++) {
    assert.equal(count(dates[i], dates[i + 1499]), 1000);
  }
  assert.equal(Math.max(...reads.values()), 1);
});

test("L2 交期汇总用实际优先，基线不全不比较，全部登记后才算完成", () => {
  const m = plan.analyze(sample()),
    a = m.items.get("at0"),
    b = m.items.get("at1");
  const summary = () => delivery([a, b], false, "2027-02-01", {});
  a.task.baseline = "2027-01-07";
  assert.equal(summary().delta, null);
  b.task.baseline = "2027-01-08";
  assert.equal(summary().delta, 1);
  a.task.actual = "2027-01-13";
  assert.equal(summary().due, "2027-01-13");
  assert.equal(summary().actual, "");
  assert.equal(summary().delta, 3);
  b.task.actual = "2027-01-06";
  assert.equal(summary().label, "已完成");
  assert.equal(summary().actual, "2027-01-13");
  assert.equal(plan.completion([a, b]), "2027-01-11");
  assert.equal(plan.coordinate(a.task.owner, [a.task.id], m, {}), null);
});
test("补齐基线跳过未排、已完成和已有基线的特性，不覆盖历史", () => {
  const m = plan.analyze(sample());
  const items = ["at0", "at1", "at2", "dt1"].map((id) => m.items.get(id));
  items[0].task.baseline = "2026-12-20";
  items[1].task.actual = "2027-01-10";
  assert.deepEqual(
    plan.baselineCandidates(items).map((i) => i.task.id),
    ["at2"],
  );
  assert.equal(plan.bounds(items[0].project, m).start, "2026-12-20");
});
test("均匀投入末日取余或等值设置仍显示连续条，暂停和削减用波形", () => {
  const t = { start: "2027-01-04", days: 0.7, rate: 0.3 };
  const variable = (profile) => plan.schedule({ ...t, profile }, {}).variable;
  assert.equal(variable(), false);
  assert.equal(variable([null, 0.3, 0.1]), false);
  assert.equal(variable([0, 0.3]), true);
  assert.equal(variable([null, 0.2]), true);
});
