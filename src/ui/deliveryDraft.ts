import {
  add,
  fmt,
  MAX_WORKDAYS,
  schedule,
  workingDays,
  type Calendar,
  type Task,
} from "../domain/plan.ts";

export type Delivery = NonNullable<Task["delivery"]>;

export function defaultDelivery(total: number): Delivery {
  return {
    repair: fmt(Math.max(0, total) * 0.2),
    testDays: 5,
    unit: "work",
    strategy: "parallel",
  };
}

// Copy the working-day pattern, including all gaps before the first reservation.
export function initialRepairs(task: Task, cal: Calendar) {
  const d = task.delivery!;
  const { release, repairSlots } = schedule(task, cal);
  const end = repairSlots.at(-1)?.day;
  if (release && end) {
    const loads = new Map(repairSlots.map((s) => [s.day, s.load]));
    const profile: number[] = [];
    for (const day of workingDays(add(release, 1), cal)) {
      profile.push(loads.get(day) ?? 0);
      if (day === end) break;
    }
    return profile;
  }
  // With no dates, use relative working days. No calendar is inferred.
  const count = Math.max(
    1,
    Math.min(MAX_WORKDAYS, Math.ceil(d.repair), 3000),
    Math.max(1, Math.min(365, Math.floor(d.testDays))),
  );
  const cents = Math.round(d.repair * 100);
  return Array.from(
    { length: count },
    (_, i) =>
      (Math.round(((i + 1) * cents) / count) -
        Math.round((i * cents) / count)) /
      100,
  );
}

export function repairBalance(d: Delivery) {
  return fmt(d.repair - (d.profile ?? []).reduce((sum, v) => sum + v, 0));
}

export function deliveryWarning(task: Task) {
  const d = task.delivery;
  if (!d) return "";
  if (d.repair < 0 || d.repair >= task.days)
    return "修复预留包含在总量内，请至少保留 0.01 人日开发投入。";
  if (d.testDays < 1 || d.testDays > 365 || !Number.isInteger(d.testDays))
    return "请设置 1–365 天的测试周期。";
  const diff = repairBalance(d);
  if (d.strategy === "custom" && diff)
    return (
      "修复曲线" +
      (diff > 0 ? "还差 " : "超出 ") +
      Math.abs(diff) +
      " 人日，请调整曲线或按曲线合计更新预留。"
    );
  return "";
}
