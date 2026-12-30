import { diff, work, type Calendar } from "../../domain/calendar.ts";
import type { Mark } from "../../domain/plan.ts";
import { ruler } from "../../domain/timeline.ts";

// The board already has the projected columns. A hidden date falls on the
// leading boundary of the next visible day, including either end of the axis.
function boundary(days: string[], date: string, after = false) {
  let low = 0,
    high = days.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (days[mid] < date || (after && days[mid] === date)) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function studioMarks(
  marks: Mark[],
  days: string[],
  first: string,
  last: string,
) {
  const groups = new Map<number, Mark[]>();
  const visible = marks
    .filter((m) => m.date >= first && m.date <= last)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const mark of visible) {
    const index = boundary(days, mark.date);
    const group = groups.get(index);
    if (group) group.push(mark);
    else groups.set(index, [mark]);
  }
  return groups;
}

// Labels can move inwards at the right edge. Grid lines stay on their dates.
export function markerLabels(
  groups: Map<number, Mark[]>,
  days: string[],
  cell: number,
) {
  const labels: {
    left: number;
    width: number;
    marks: Mark[];
    showDate: boolean;
  }[] = [];
  const width = days.length * cell;
  const minimum = 72;
  for (const [index, marks] of groups) {
    const left = Math.max(0, Math.min(width - 80, index * cell));
    const previous = labels.at(-1);
    if (previous && left - previous.left < minimum) {
      previous.marks.push(...marks);
    } else {
      if (previous) previous.width = left - previous.left;
      labels.push({
        left,
        width: width - left,
        marks: [...marks],
        showDate: marks[0].date !== days[index],
      });
    }
  }
  return labels;
}

type Columns = { offset: number; count: number };

// Keep natural boundaries when they fit. Merge tiny fragments, including
// partial weeks and phases that fall entirely on hidden dates.
function combine<T extends Columns>(parts: T[], minimum: number) {
  const groups: T[][] = [];
  let count = 0;
  for (const part of parts) {
    if (!groups.length || count >= minimum) {
      groups.push([]);
      count = 0;
    }
    groups.at(-1)!.push(part);
    count += part.count;
  }
  if (count < minimum && groups.length > 1) {
    const tail = groups.pop()!;
    groups.at(-1)!.push(...tail);
  }
  return groups.map((group) => {
    const { offset } = group[0];
    const end = group.at(-1)!;
    return { group, offset, count: end.offset + end.count - offset };
  });
}

type Phase = Mark & { from: string; to: string };
export function phaseBands(
  phases: Phase[],
  days: string[],
  cell: number,
  first: string,
  last: string,
) {
  const parts: (Columns & { phase: Phase; color: number })[] = [];
  for (const [i, phase] of phases.entries()) {
    if (phase.from > last || phase.to < first) continue;
    const offset = boundary(days, phase.from);
    const next = boundary(days, phase.to, true);
    parts.push({ offset, count: next - offset, phase, color: i % 4 });
  }
  // A milestone can extend the axis far beyond the project. Never include
  // those outside columns in a phase just to make its label wider.
  const bands = combine(parts, 30 / cell).map(({ group, offset, count }) => ({
    offset,
    count,
    color: group.find((p) => p.count)?.color ?? 4,
    phases: group.map((p) => p.phase),
  }));
  // A phase made up of hidden days still has a boundary. Keep its zero
  // columns there so only the label, not the timeline, needs extra width.
  if (!bands.length)
    return [{ offset: 0, count: days.length, color: 4, phases: [] }];
  const before = bands[0].offset;
  const end = bands.at(-1)!;
  const after = end.offset + end.count;
  if (before) bands.unshift({ offset: 0, count: before, color: 4, phases: [] });
  if (after < days.length)
    bands.push({
      offset: after,
      count: days.length - after,
      color: 4,
      phases: [],
    });
  return bands;
}

export function scaleTicks(
  days: string[],
  cell: number,
  first: string,
  last: string,
) {
  // Below 30px the studio switches from individual start buttons to groups.
  // The shared ruler uses 26px for a non-interactive day tick.
  const { ticks, unit } = ruler(
    { first, count: diff(last, first) + 1 },
    Math.min(cell, 25) * days.length,
    days,
  );
  return combine(ticks, 45 / cell).map(({ offset, count }) => ({
    offset,
    count,
    unit,
    date: days[offset],
    last: days[offset + count - 1],
  }));
}

export function lowestBalance(
  { offset, count }: Columns,
  days: string[],
  available: number[],
  calendar?: Calendar,
) {
  let lowest: { day: string; value: number } | undefined;
  for (let i = offset; i < offset + count; i++) {
    if (calendar && !work(days[i], calendar)) continue;
    if (!lowest || available[i] < lowest.value)
      lowest = { day: days[i], value: available[i] };
  }
  return lowest;
}
