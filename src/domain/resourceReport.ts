import {
  add,
  fmt,
  projectEffort,
  work,
  type Calendar,
  type Item,
  type Model,
  type Project,
} from "./plan.ts";
import { normalized } from "./staffing.ts";

export type Grouping = "type" | "member" | "role";
type Bucket = { label: string; days: number };
type Month = {
  key: string;
  days: number;
  unassigned: number;
  workdays: number;
} & Record<Grouping, Map<string, Bucket>>;

export function itemRole(item: Item, m: Model) {
  return (
    item.task.role?.trim() || m.people.get(item.task.owner)?.role.trim() || ""
  );
}

export function monthlySeries(months: Month[], group: Grouping) {
  const series = new Map<string, Bucket & { id: string }>();
  for (const month of months) {
    for (const [id, bucket] of month[group]) {
      const previous = series.get(id)?.days ?? 0;
      series.set(id, {
        id,
        label: bucket.label,
        days: fmt(previous + bucket.days),
      });
    }
  }
  return Array.from(series.values()).sort((a, b) => b.days - a.days);
}

function addBucket(
  map: Map<string, Bucket>,
  id: string,
  label: string,
  amount: number,
) {
  const bucket = map.get(id) ?? { label, days: 0 };
  bucket.days = fmt(bucket.days + amount);
  map.set(id, bucket);
}

export function resourceReport(
  inputs: Item[],
  p: Project,
  m: Model,
  calendar: Calendar,
) {
  const special = inputs.filter((i) => i.task.mode);
  const items = inputs.filter((i) => !i.task.mode);
  const bucket = (label: string) => ({ label, items: [] as Item[], days: 0 });
  const byState = {
    assignedScheduled: bucket("已分配 · 已排期"),
    assignedUnscheduled: bucket("已分配 · 未排期"),
    unassignedScheduled: bucket("待分配 · 已排期"),
    unassignedUnscheduled: bucket("待分配 · 未排期"),
  };
  const byOwner = new Map<string, Item[]>();
  let from = p.from,
    to = p.to;
  for (const item of items) {
    const { task, end, start } = item;
    const state = task.owner
      ? end
        ? byState.assignedScheduled
        : byState.assignedUnscheduled
      : end
        ? byState.unassignedScheduled
        : byState.unassignedUnscheduled;
    state.items.push(item);
    state.days = fmt(state.days + task.days);
    if (!byOwner.has(task.owner)) byOwner.set(task.owner, []);
    byOwner.get(task.owner)!.push(item);
    if (start && start < from) from = start;
    if (end > to) to = end;
  }

  const owners = [...m.people.values(), undefined].flatMap((person) => {
    const tasks = byOwner.get(person?.id ?? "");
    if (!tasks) return [];
    const daily = new Map<string, number>();
    let peak = 0;
    for (const item of tasks)
      for (const { day, load } of item.slots) {
        const total = fmt((daily.get(day) ?? 0) + load);
        daily.set(day, total);
        peak = Math.max(peak, total);
      }
    return [{ person, tasks, effort: projectEffort(tasks), peak }];
  });

  // Count full civil months, including partial first/last project months.
  const calendarMonths = new Map<string, Month>();
  const after = add(to.slice(0, 7) + "-01", 32).slice(0, 7) + "-01";
  for (let day = from.slice(0, 7) + "-01"; day < after; day = add(day, 1)) {
    const id = day.slice(0, 7);
    if (!calendarMonths.has(id))
      calendarMonths.set(id, {
        key: id,
        days: 0,
        unassigned: 0,
        workdays: 0,
        type: new Map(),
        role: new Map(),
        member: new Map(),
      });
    if (work(day, calendar)) calendarMonths.get(id)!.workdays++;
  }
  for (const item of items) {
    if (!item.end) continue;
    const { owner } = item.task;
    const role = itemRole(item, m);
    const repair = new Set(item.repairSlots?.map((s) => s.day));
    for (const { day, load } of item.slots) {
      const label = item.overhead
        ? "公共投入"
        : repair.has(day)
          ? "问题修复"
          : item.task.delivery
            ? "开发与联调"
            : "特性投入";
      const month = calendarMonths.get(day.slice(0, 7))!;
      month.days = fmt(month.days + load);
      if (!owner) month.unassigned = fmt(month.unassigned + load);
      addBucket(month.type, label, label, load);
      addBucket(month.role, normalized(role), role || "岗位待定", load);
      addBucket(
        month.member,
        owner,
        m.memberNames.get(owner) ?? "待分配",
        load,
      );
    }
  }
  return {
    items,
    special,
    states: Object.values(byState),
    byState,
    unscheduledDays: fmt(
      byState.assignedUnscheduled.days + byState.unassignedUnscheduled.days,
    ),
    owners,
    from,
    to,
    effort: projectEffort(items),
    months: [...calendarMonths.values()],
  };
}
export type ResourceReport = ReturnType<typeof resourceReport>;
