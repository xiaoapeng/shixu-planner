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

export function estimateLimits(total: number, repair: number, split: boolean) {
  const development = fmt(total - repair);
  return {
    development: { min: 0.01, max: fmt(3000 - repair) },
    repair: {
      min: 0,
      max: split ? fmt(3000 - development) : Math.max(0, fmt(total - 0.01)),
    },
  };
}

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
  return evenRepairs(d.repair, count);
}

// Work in hundredths, with the same cumulative rounding as parallel repairs.
export function evenRepairs(budget: number, length: number) {
  const count = Math.min(MAX_WORKDAYS, Math.max(1, length, Math.ceil(budget)));
  const cents = Math.round(budget * 100);
  return Array.from(
    { length: count },
    (_, i) =>
      (Math.round(((i + 1) * cents) / count) -
        Math.round((i * cents) / count)) /
      100,
  );
}

// Spread the difference over other active days, keeping pauses and the
// selected day intact. Offer extra days explicitly when all reach capacity.
export function balanceRepairs(
  profile: number[],
  budget: number,
  selected: number,
) {
  const values = profile.map((v) => Math.round(v * 100));
  const target = Math.round(budget * 100);
  if (
    !Number.isSafeInteger(target) ||
    target < 0 ||
    target > 300000 ||
    values[selected] > target
  )
    return null;
  let delta = target - values.reduce((a, b) => a + b, 0);
  let active = values.flatMap((v, i) => (v > 0 && i !== selected ? [i] : []));
  while (delta && active.length) {
    const amount = delta;
    active.forEach((i, j) => {
      const share =
        Math.round(((j + 1) * amount) / active.length) -
        Math.round((j * amount) / active.length);
      const next = Math.max(0, Math.min(100, values[i] + share));
      delta -= next - values[i];
      values[i] = next;
    });
    active = active.filter((i) =>
      delta > 0 ? values[i] < 100 : values[i] > 0,
    );
  }
  if (delta < 0 || values.length + Math.ceil(delta / 100) > MAX_WORKDAYS)
    return null;
  for (; delta > 0; delta -= 100) values.push(Math.min(100, delta));
  return values.map((n) => n / 100);
}

export function repairBalance(d: Delivery) {
  return fmt(d.repair - (d.profile ?? []).reduce((sum, v) => sum + v, 0));
}

export function deliveryWarning(task: Task, checkBalance = true) {
  const d = task.delivery;
  if (!d) return "";
  if (d.repair < 0 || d.repair >= task.days)
    return "修复预留包含在总量内，请至少保留 0.01 人日开发投入。";
  if (d.testDays < 1 || d.testDays > 365 || !Number.isInteger(d.testDays))
    return "请设置 1–365 天的测试周期。";
  const diff = repairBalance(d);
  if (checkBalance && d.strategy === "custom" && diff)
    return (
      "修复曲线" +
      (diff > 0 ? "还差 " : "超出 ") +
      Math.abs(diff) +
      " 人日，请调整曲线或按曲线合计更新预留。"
    );
  return "";
}
