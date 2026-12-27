import {
  gapTotals,
  isGap,
  type GapLine,
  type GapProject,
} from "./gapReport.ts";
import { add, fmt, workdayDelta, type Calendar } from "./plan.ts";
import { monthSpan } from "./timeline.ts";

type Amounts = {
  conflict: number;
  unassigned: number;
  // Role shortage is a subset of unassigned effort, never a third addend.
  shortage: number;
  gap: number;
};
export type GapDay = Amounts & { day: string; lines: GapLine[] };
export type GapPeriod = Amounts & {
  key: string;
  from: string;
  to: string;
  workdays: number;
  average: number | null;
  peak: number;
  peakDay: string;
  days: GapDay[];
};

// Sum the original daily shares, even if spare capacity exists. A person
// with free time is not yet an assignee for any of the open work.
export function gapTrend(
  projects: GapProject[],
  calendar: Calendar,
  unit: "month" | "quarter",
): GapPeriod[] {
  if (!projects.length) return [];
  let { from, to } = projects[0].project;
  const daily = new Map<string, GapLine[]>();
  for (const { project, phases } of projects) {
    if (project.from < from) from = project.from;
    if (project.to > to) to = project.to;
    for (const phase of phases) {
      for (const line of phase.lines) {
        const { kind, day, days } = line;
        if (!isGap(kind)) continue;
        if (days <= 0 || !day) continue;
        if (day < from) from = day;
        if (day > to) to = day;
        const lines = daily.get(day) ?? [];
        lines.push(line);
        daily.set(day, lines);
      }
    }
  }

  const days = [...daily]
    .map(([day, lines]) => {
      const { conflict, shortage, unassigned, gap } = gapTotals(lines);
      return { day, lines, conflict, shortage, unassigned, gap };
    })
    .sort((a, b) => a.day.localeCompare(b.day));
  const periods: GapPeriod[] = [];
  const size = unit === "month" ? 1 : 3;
  const offset = (Number(from.slice(5, 7)) - 1) % size;
  let first = monthSpan(from, -offset).first;
  let index = 0;
  while (first <= to) {
    const last = monthSpan(first, size - 1);
    const end = add(last.first, last.count - 1);
    const workdays = workdayDelta(add(first, -1), end, calendar);
    const key =
      unit === "month"
        ? first.slice(0, 7)
        : first.slice(0, 5) + "Q" + Math.ceil(Number(first.slice(5, 7)) / 3);
    let conflict = 0,
      unassigned = 0,
      shortage = 0;
    let peak = 0,
      peakDay = "";
    const start = index;
    while (index < days.length && days[index].day <= end) {
      const d = days[index++];
      conflict = fmt(conflict + d.conflict);
      unassigned = fmt(unassigned + d.unassigned);
      shortage = fmt(shortage + d.shortage);
      if (d.gap > peak) {
        peak = d.gap;
        peakDay = d.day;
      }
    }
    const gap = fmt(conflict + unassigned);
    periods.push({
      key,
      from: first,
      to: end,
      workdays,
      gap,
      conflict,
      unassigned,
      shortage,
      average: workdays ? gap / workdays : null,
      peak,
      peakDay,
      days: days.slice(start, index),
    });
    first = add(end, 1);
  }
  return periods;
}
