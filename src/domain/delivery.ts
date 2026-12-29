import { add, validDate, work, type Calendar } from "./calendar.ts";
import type { Slot, Task } from "./plan.ts";

export type Delivery = {
  repair: number;
  testDays: number;
  unit: "work" | "calendar";
  strategy: "parallel" | "after" | "custom";
  profile?: number[];
  releaseBaseline?: string;
  actual?: string;
  repairing?: boolean;
  freeDevelopment?: string;
  freeRepair?: string;
};

const cents = (n: number) => Math.round(n * 100);
export function developmentCents(t: Task) {
  return cents(t.days) - cents(t.delivery?.repair ?? 0);
}

function length(t: Task, count: number) {
  const d = t.delivery!;
  const repair = cents(d.repair);
  if (d.strategy === "after") return count + Math.ceil(repair / cents(t.rate));
  if (d.strategy === "custom")
    return Math.max(count, (d.profile?.findLastIndex((x) => x > 0) ?? -1) + 1);
  return Math.max(count, Math.ceil(repair / 100));
}

// Without a dated calendar only a lower bound is known for calendar-day
// testing. The dated schedule also enforces the combined 3600 workday limit.
export function minimumTail(t: Task) {
  return length(t, t.delivery!.unit === "work" ? t.delivery!.testDays : 0);
}

// Apply the same repair algorithm to both a published curve and every
// candidate placement. dayAt(1) is the first working day after release.
// Starting on the next calendar day means testing can end on a weekend.
function projectRepair(
  t: Task,
  release: string,
  limit: number,
  dayAt: (offset: number) => string | undefined,
  accepts: (day: string, load: number) => boolean,
  includePauses: boolean,
) {
  const d = t.delivery!;
  if (
    !validDate(release) ||
    !Number.isInteger(d.testDays) ||
    d.testDays < 1 ||
    d.testDays > 365
  )
    return "";
  let count = d.testDays;
  let end: string;
  if (d.unit === "calendar") {
    end = add(release, d.testDays);
    if (!validDate(end)) return "";
    // Binary search among workdays, avoiding repeated scans of long waits.
    let low = 0,
      high = count;
    while (low < high) {
      const mid = Math.ceil((high + low) / 2);
      const date = dayAt(mid);
      if (date && date <= end) low = mid;
      else high = mid - 1;
    }
    count = low;
  } else {
    end = dayAt(count) ?? "";
    if (!end) return "";
  }
  const n = length(t, count);
  if (!Number.isInteger(n) || n > limit) return "";
  const budget = cents(d.repair);
  let used = 0;
  const first = !includePauses && d.strategy === "after" ? count : 0;
  for (let i = first; i < n; i++) {
    const amount =
      d.strategy === "custom"
        ? cents(d.profile?.[i] ?? 0)
        : d.strategy === "after"
          ? i < count
            ? 0
            : Math.min(budget - used, cents(t.rate))
          : Math.round((budget * (i + 1)) / n) - used;
    if (!(amount >= 0 && amount <= 100)) return "";
    if (!amount && !includePauses) continue;
    const day = dayAt(i + 1);
    if (!day || !accepts(day, amount / 100)) return "";
    used += amount;
    if (amount && day > end) end = day;
  }
  return used === budget ? end : "";
}

export function repairCurve(
  t: Task,
  release: string,
  calendar: Calendar,
  limit: number,
) {
  let cursor = release;
  const dates: string[] = [];
  function dayAt(offset: number) {
    while (dates.length < offset) {
      if (cursor >= "2099-12-31") return;
      cursor = add(cursor, 1);
      if (work(cursor, calendar)) dates.push(cursor);
    }
    return dates[offset - 1];
  }
  const timeline: Slot[] = [],
    repairSlots: Slot[] = [];
  const end = projectRepair(
    t,
    release,
    limit,
    dayAt,
    (day, load) => {
      const slot = { day, load };
      timeline.push(slot);
      if (load) repairSlots.push(slot);
      return true;
    },
    true,
  );
  if (!end) return null;
  while (timeline.length && timeline.at(-1)!.day > end) timeline.pop();
  return { timeline, repairSlots, end };
}

// The search can test thousands of possible handoffs. Index dates and
// availability once per candidate person; materialize only the winning curve.
export function repairSearch(
  t: Task,
  dates: Iterable<string>,
  limit: number,
  free: (day: string) => number,
) {
  const iterator = dates[Symbol.iterator]();
  const cache: string[] = [];
  const capacity = new Map<string, number>();
  function dayAt(index: number) {
    while (cache.length <= index) {
      const day = iterator.next();
      if (day.done) return;
      cache.push(day.value);
    }
    return cache[index];
  }
  function accepts(day: string, load: number) {
    let value = capacity.get(day);
    if (value === undefined) {
      value = free(day);
      capacity.set(day, value);
    }
    return load <= value;
  }
  return (index: number, remaining = limit - index - 1) =>
    projectRepair(
      t,
      dayAt(index) ?? "",
      remaining,
      (offset) => dayAt(index + offset),
      accepts,
      false,
    );
}

// Keep the promised curve for cost and baseline comparisons. Only capacity
// reservations after the explicitly confirmed cutoff are relinquished.
export function reserved(t: Task, release: string, day: string) {
  const d = t.delivery;
  if (!d || !release) return true;
  const cutoff = day <= release ? d.freeDevelopment : d.freeRepair;
  return !cutoff || day <= cutoff;
}
