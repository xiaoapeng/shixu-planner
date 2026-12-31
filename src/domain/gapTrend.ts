import {
  gapTotals,
  isGap,
  type GapLine,
  type GapProject,
} from "./gapReport.ts";
import { reserved } from "./delivery.ts";
import { add, work, type Calendar, type Item, type Model } from "./plan.ts";
import { monthSpan } from "./timeline.ts";

type Amounts = {
  conflict: number;
  unassigned: number;
  // Role shortage is a subset of unassigned effort, never a third addend.
  shortage: number;
  gap: number;
};
export type GapDay = Amounts & { day: string; lines: GapLine[] };
// All effort figures stay in person-days. Convert only after aggregation.
export type GapPeriod = Amounts & {
  key: string;
  from: string;
  to: string;
  workdays: number;
  capacity: number;
  // The team's capacity is partitioned into outside, in-scope and idle time.
  occupied: number;
  booked: number;
  idle: number;
  available: number;
  demand: number;
  balance: number;
  groupDemand: number;
  outsideUnassigned: number;
  peak: number;
  peakDay: string;
  days: GapDay[];
};

const cents = (n: number) => Math.round(n * 100);

// Four months of context, the current month, then seven months ahead.
// At either supported calendar boundary, slide the whole year into range.
export function gapYear(day: string) {
  const start = monthSpan(day, -4).first;
  const from = start > "2099-01-01" ? "2099-01-01" : start;
  const end = monthSpan(from, 11);
  return { from, to: add(end.first, end.count - 1) };
}

// The model has already removed released bookings. Cap outside usage for
// each member and date, so an overload cannot consume another person's time.
function bookings(model: Model, included: (item: Item) => boolean) {
  const daily = new Map<
    string,
    {
      demand: number;
      occupied: number;
      booked: number;
      groupDemand: number;
      outsideUnassigned: number;
    }
  >();
  function at(day: string) {
    let row = daily.get(day);
    if (!row) {
      row = {
        demand: 0,
        occupied: 0,
        booked: 0,
        groupDemand: 0,
        outsideUnassigned: 0,
      };
      daily.set(day, row);
    }
    return row;
  }
  for (const cell of model.cells.values()) {
    const row = at(cell.day);
    let outside = 0;
    for (const { item, load } of cell.items) {
      if (included(item)) row.demand += cents(load);
      else outside += cents(load);
    }
    // Allocate outside work first, as for the project's available capacity.
    // An overbooked person cannot consume another person's idle time.
    const limit = cents(cell.limit);
    const used = cents(cell.used);
    const elsewhere = Math.min(limit, outside);
    row.occupied += elsewhere;
    row.booked += Math.min(limit, used) - elsewhere;
    row.groupDemand += used;
  }
  // An unassigned slot has demand but no personal booking. Count its load
  // directly, not the role-shortage shares from the gap report.
  for (const item of model.items.values()) {
    if (item.task.owner || item.task.actual) continue;
    const inside = included(item);
    for (const { day, load } of item.slots) {
      if (!load || !reserved(item.task, item.release, day)) continue;
      const row = at(day);
      row.groupDemand += cents(load);
      if (inside) row.demand += cents(load);
      else row.outsideUnassigned += cents(load);
    }
  }
  return daily;
}

// Availability windows are inclusive and non-overlapping per member.
// Track rate changes once instead of scanning all members on every date.
function capacityChanges(model: Model, first: string) {
  const changes = new Map<string, number>();
  function change(day: string, delta: number) {
    changes.set(day, (changes.get(day) ?? 0) + delta);
  }
  for (const person of model.people.values()) {
    change(first, cents(person.rate));
    for (const window of person.windows) {
      if (window.to < first) continue;
      const delta = cents(window.rate) - cents(person.rate);
      change(window.from < first ? first : window.from, delta);
      change(add(window.to, 1), -delta);
    }
  }
  return changes;
}

export function gapTrend(
  projects: GapProject[],
  calendar: Calendar,
  unit: "month" | "quarter",
  model: Model,
  scope?: ReadonlySet<string>,
  include?: { from: string; to: string },
): GapPeriod[] {
  if (!projects.length) return [];
  const ids = new Set(projects.map(({ project }) => project.id));
  const included = (item: Item) =>
    ids.has(item.project.id) &&
    (!scope || (!item.overhead && scope.has(item.task.id)));
  const loads = bookings(model, included);
  let { from, to } = projects[0].project;
  for (const [day, row] of loads) {
    if (!row.demand) continue;
    if (day < from) from = day;
    if (day > to) to = day;
  }
  const daily = new Map<string, GapLine[]>();
  for (const { project, phases } of projects) {
    if (project.from < from) from = project.from;
    if (project.to > to) to = project.to;
    for (const phase of phases) {
      for (const line of phase.lines) {
        const { kind, day, days } = line;
        if (!isGap(kind) || days <= 0 || !day || !included(line.item)) continue;
        if (day < from) from = day;
        if (day > to) to = day;
        const lines = daily.get(day) ?? [];
        lines.push(line);
        daily.set(day, lines);
      }
    }
  }
  // Extend the coverage for the rolling year without losing the full-period
  // peak or the next gap in a project outside the visible year.
  if (include) {
    if (include.from < from) from = include.from;
    if (include.to > to) to = include.to;
  }
  const periods: GapPeriod[] = [];
  const size = unit === "month" ? 1 : 3;
  const offset = (Number(from.slice(5, 7)) - 1) % size;
  let first = monthSpan(from, -offset).first;
  const changes = capacityChanges(model, first);
  let rate = 0;
  while (first <= to) {
    const last = monthSpan(first, size - 1);
    const end = add(last.first, last.count - 1);
    const key =
      unit === "month"
        ? first.slice(0, 7)
        : first.slice(0, 5) + "Q" + Math.ceil(Number(first.slice(5, 7)) / 3);
    let workdays = 0,
      capacity = 0,
      occupied = 0,
      booked = 0,
      demand = 0,
      groupDemand = 0,
      outsideUnassigned = 0;
    let conflict = 0,
      unassigned = 0,
      shortage = 0;
    let peak = 0,
      peakDay = "";
    const days: GapDay[] = [];
    for (let day = first; day <= end; day = add(day, 1)) {
      rate += changes.get(day) ?? 0;
      if (!work(day, calendar)) continue;
      workdays++;
      capacity += rate;
      const load = loads.get(day);
      if (load) {
        demand += load.demand;
        occupied += load.occupied;
        booked += load.booked;
        groupDemand += load.groupDemand;
        outsideUnassigned += load.outsideUnassigned;
      }
      const lines = daily.get(day);
      if (!lines) continue;
      const d = gapTotals(lines);
      days.push({
        day,
        lines,
        gap: d.gap,
        unassigned: d.unassigned,
        conflict: d.conflict,
        shortage: d.shortage,
      });
      conflict += cents(d.conflict);
      unassigned += cents(d.unassigned);
      shortage += cents(d.shortage);
      if (d.gap > peak) {
        peak = d.gap;
        peakDay = day;
      }
    }
    const available = capacity - occupied;
    periods.push({
      key,
      from: first,
      to: end,
      workdays,
      capacity: capacity / 100,
      occupied: occupied / 100,
      booked: booked / 100,
      idle: (available - booked) / 100,
      available: available / 100,
      demand: demand / 100,
      balance: (available - demand) / 100,
      groupDemand: groupDemand / 100,
      outsideUnassigned: outsideUnassigned / 100,
      gap: (conflict + unassigned) / 100,
      conflict: conflict / 100,
      unassigned: unassigned / 100,
      shortage: shortage / 100,
      peak,
      peakDay,
      days,
    });
    first = add(end, 1);
  }
  return periods;
}
