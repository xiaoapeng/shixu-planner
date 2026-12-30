import type { ScheduleGap } from "./scheduleGaps.ts";
import {
  add,
  diff,
  week,
  md,
  range,
  work,
  fmt,
  key,
  capacity,
  type Item,
  deliveryDates,
  forecastDue,
  type compareDue,
  type Data,
  type Calendar,
  type Model,
} from "./plan.ts";

export type Span = { first: string; count: number };
const min = "2000-01-01",
  max = "2099-12-31";
const clamp = (value: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, value));

function monthStart(d: string, delta: number) {
  return new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1 + delta, 1))
    .toISOString()
    .slice(0, 10);
}
export function monthSpan(d: string, delta = 0): Span {
  const date = monthStart(d, delta);
  const first = date < min ? min : date > max ? "2099-12-01" : date;
  return { first, count: diff(monthStart(first, 1), first) };
}
export function shiftSpan({ first, count }: Span, delta: number): Span {
  return {
    first: add(
      first,
      clamp(delta, diff(min, first), diff(max, first) - count + 1),
    ),
    count,
  };
}

// Undo roundoff when converting a scrolled pixel offset to a ratio and back.
// An exact boundary belongs to the next column, except at the right edge.
export function zoomColumn(count: number, ratio: number) {
  return clamp(Math.floor(count * ratio + 1e-10), 0, count - 1);
}

export function zoomCells(
  count: number,
  direction: number,
  ratio: number,
  limit: number,
  minCount = 3,
  magnification = direction > 0 ? 4 / 3 : 0.75,
) {
  const next = clamp(
    Math.round(count / magnification),
    direction > 0 ? minCount : 3,
    limit,
  );
  return {
    count: next,
    delta: zoomColumn(count, ratio) - zoomColumn(next, ratio),
  };
}
export function zoomSpan(
  span: Span,
  direction: number,
  ratio: number,
  limit: number,
  magnification?: number,
): Span {
  const { count, delta } = zoomCells(
    span.count,
    direction,
    ratio,
    limit,
    Math.min(3, span.count),
    magnification,
  );
  return shiftSpan({ first: span.first, count }, delta);
}

// Date spans retain natural start/end boundaries. Only the screen columns are compressed.
export function dateWindow(
  span: Span,
  calendar: Calendar | null,
  gaps: readonly ScheduleGap[] = [],
) {
  const { first, count } = span;
  const last = add(first, count - 1);
  // Gaps are ordered, inclusive and disjoint. Each first day represents one
  // screen column, even when the interval spans several work weeks.
  function gapAt(d: string) {
    let lo = 0,
      hi = gaps.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const gap = gaps[mid];
      if (d < gap.first) hi = mid;
      else if (d > gap.last) lo = mid + 1;
      else return gap;
    }
  }
  const visible = (d: string) => {
    const gap = gapAt(d);
    return gap ? d === gap.first : !calendar || work(d, calendar);
  };
  const compressed = calendar !== null || gaps.length > 0;
  const dates = range(count)
    .map((n) => add(first, n))
    .filter(visible);
  const columns = dates.length;
  // Folded days share their placeholder. Other hidden dates are boundaries
  // just before the next displayed column.
  function position(d: string) {
    if (d < first) return -1;
    if (d > last) return columns;
    d = gapAt(d)?.first ?? d;
    let lo = 0,
      hi = columns;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (dates[mid] < d) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function step(d: string, n: number) {
    if (!compressed) return add(d, n);
    const direction = Math.sign(n);
    for (let remaining = Math.abs(n); remaining > 0;) {
      const gap = gapAt(d);
      if (gap) d = direction > 0 ? gap.last : gap.first;
      if (direction > 0 ? d >= max : d <= min) break;
      d = add(d, direction);
      if (direction < 0) d = gapAt(d)?.first ?? d;
      if (visible(d)) remaining--;
    }
    return d;
  }
  function at(i: number) {
    if (!columns) return first;
    return (
      dates[i] ??
      (i < 0 ? step(dates[0], i) : step(dates[columns - 1], i - columns + 1))
    );
  }
  function frame(offset: number, length: number) {
    let left = at(offset),
      right = at(offset + length - 1);
    if (gaps.length) {
      // At the year limits, fill from the reachable edge in screen columns.
      // Never truncate a placeholder at the right edge to just its first day.
      if (left === min && offset < 0)
        right = step(min, length - Number(visible(min)));
      else if (right === max && offset + length > columns)
        left = step(max, Number(visible(max) || !!gapAt(max)) - length);
      left = gapAt(left)?.first ?? left;
      right = gapAt(right)?.last ?? right;
    }
    return { first: left, count: diff(right, left) + 1 };
  }
  function pan(n: number) {
    if (!compressed || !columns || !n) return shiftSpan(span, n);
    const next = frame(n, columns);
    if (gaps.length) return next;
    if (next.first === min || add(next.first, next.count - 1) === max)
      return shiftSpan(span, diff(next.first, first));
    return next;
  }
  function zoom(
    dir: number,
    ratio: number,
    limit: number,
    fit?: Span,
    magnification?: number,
  ) {
    if (magnification === 1) return span;
    if (dir < 0 && count >= limit) return span;
    // A preset month may be longer than the entire project. Zooming in should
    // still take just one step. At maximum extent reset to the actual bounds.
    const cap = Math.max(limit, count);
    let next: Span;
    if (!compressed || !columns)
      next = zoomSpan(span, dir, ratio, cap, magnification);
    else {
      const z = zoomCells(
        columns,
        dir,
        ratio,
        cap,
        Math.min(columns, 3),
        magnification,
      );
      if (z.count === columns) return span;
      next = frame(z.delta, z.count);
      if (gaps.length && dir < 0 && fit && next.count >= limit) return fit;
      if (next.count > cap)
        next = zoomSpan(span, dir, ratio, cap, magnification);
    }
    if (dir < 0 && fit && next.count >= limit) return fit;
    return next;
  }
  function marker(
    actual: string,
    delta: number,
    shift: number,
    kind: "mark" | "phase",
  ) {
    if (!delta || !columns) return actual;
    // Milestones are centered in a cell. Phase dividers sit at its leading edge.
    const betweenColumns =
      kind === "mark" && !visible(actual) && !gapAt(actual) && delta > 0;
    const index = position(actual) + delta - (betweenColumns ? 1 : 0);
    return at(clamp(index, shift, shift + columns - 1));
  }
  return { dates, position, step, at, pan, zoom, visible, marker, gapAt };
}
type Tick = {
  date: string;
  last: string;
  offset: number;
  count: number;
  label: string;
};
export function ruler(
  { first, count }: Span,
  width: number,
  dates = range(count).map((i) => add(first, i)),
  gaps: readonly ScheduleGap[] = [],
) {
  const size = width / Math.max(1, dates.length);
  const breaks = new Map(gaps.map((gap) => [gap.first, gap.last]));
  const omitted = gaps.reduce((n, gap) => n + diff(gap.last, gap.first), 0);
  const naturalSize = width / Math.max(1, count - omitted);
  const unit =
    size >= 26
      ? "day"
      : naturalSize >= 5.5
        ? "week"
        : naturalSize >= 1.25
          ? "month"
          : naturalSize >= 0.4
            ? "quarter"
            : "year";
  const groups = (
    next: (day: string) => string,
    label: (day: string, pixels: number) => string,
  ) => {
    const parts: Tick[] = [];
    for (let offset = 0; offset < dates.length;) {
      const date = dates[offset],
        end = next(date);
      let stop = offset + 1;
      // A break owns one column in both bands, even across years.
      const gapEnd = breaks.get(date);
      if (!gapEnd)
        while (
          stop < dates.length &&
          dates[stop] < end &&
          !breaks.has(dates[stop])
        )
          stop++;
      const length = stop - offset;
      parts.push({
        date,
        last: gapEnd ?? dates[stop - 1],
        offset,
        count: length,
        label: gapEnd ? "" : label(date, length * size),
      });
      offset = stop;
    }
    return parts;
  };
  const month = (d: string) => +d.slice(5, 7);
  const years = (d: string, step: number) =>
    +d.slice(0, 4) + step - (+d.slice(0, 4) % step) + "-01-01";
  const monthLabel = (d: string, w: number) => (w < 29 ? "" : month(d) + "月");
  const yearLabel = (d: string, w: number) =>
    w < 43 ? "" : d.slice(0, 4) + "年";
  const bands =
    unit === "day" || unit === "week"
      ? groups(
          (d) => monthStart(d, 1),
          (d, w) =>
            w >= 92 ? d.slice(0, 4) + "年" + month(d) + "月" : monthLabel(d, w),
        )
      : unit === "year"
        ? groups(
            (d) => years(d, 10),
            (d, w) =>
              w >= 92
                ? d.slice(0, 4) +
                  " – " +
                  Math.min(
                    +years(d, 10).slice(0, 4) - 1,
                    +add(first, count - 1).slice(0, 4),
                  ) +
                  "年"
                : "",
          )
        : groups((d) => years(d, 1), yearLabel);
  const step =
    naturalSize * 365 >= 45
      ? 1
      : naturalSize * 365 >= 23
        ? 2
        : naturalSize * 365 >= 9
          ? 5
          : 10;
  const ticks =
    unit === "day"
      ? groups(
          (d) => add(d, 1),
          (d) => String(+d.slice(8)),
        )
      : unit === "week"
        ? groups(
            (d) => add(d, 7 - ((week(d) + 6) % 7)),
            (d, w) => ((week(d) === 1 || d !== first) && w >= 32 ? md(d) : ""),
          )
        : unit === "month"
          ? groups((d) => monthStart(d, 1), monthLabel)
          : unit === "quarter"
            ? groups(
                (d) => monthStart(d, 3 - ((month(d) - 1) % 3)),
                (d, w) => (w >= 30 ? "Q" + Math.ceil(month(d) / 3) : ""),
              )
            : groups((d) => years(d, step), yearLabel);
  return { unit, bands, ticks };
}

export function loadStart(cells: Iterable<{ day: string }>, now: string) {
  let upcoming = "",
    past = "";
  for (const { day } of cells) {
    if (day >= now) {
      if (day.slice(0, 7) === now.slice(0, 7) && diff(day, now) < 14)
        return now;
      if (!upcoming || day < upcoming) upcoming = day;
    } else if (day > past) past = day;
  }
  return (
    upcoming || (past ? add(past, -Math.min(13, +past.slice(8) - 1)) : now)
  );
}

export function workload(
  data: Data,
  m: Model,
  { first, count }: Span,
  days = range(count).map((i) => add(first, i)),
) {
  return data.people.map((p) => {
    const cells = days.map((d) => {
      const cell = m.cells.get(key(p.id, d));
      const cap = work(d, data.calendar) ? capacity(p, d) : 0,
        value = cell?.used ?? 0;
      return { d, cap, value, cell, over: fmt(Math.max(0, value - cap)) };
    });
    return {
      p,
      cells,
      cap: fmt(cells.reduce((n, c) => n + c.cap, 0)),
      sum: fmt(cells.reduce((n, c) => n + c.value, 0)),
    };
  });
}

export function varianceLabel(
  { baseline, due, delta }: ReturnType<typeof compareDue>,
  unit = "工作日",
) {
  if (delta === null) return "";
  if (baseline === due) return "按期";
  if (delta === 0)
    return (due > baseline ? "日期较晚" : "日期较早") + "，相差 0 " + unit;
  return (delta > 0 ? "延期 " : "提前 ") + Math.abs(delta) + " " + unit;
}
export function delivery(
  items: Item[],
  conflict: boolean,
  now: string,
  calendar: Calendar = {},
  baseline?: string,
) {
  const dates = deliveryDates(items, calendar, baseline);
  const { due, actual } = dates;
  if (actual) return { ...dates, label: "已完成", tone: "active" };
  if (!items.length) return { ...dates, label: "暂无特性", tone: "muted" };
  if (!due) {
    if (items.some((i) => i.task.mode === "unknown"))
      return { ...dates, label: "待估算", tone: "waiting" };
    const label = items.every((i) => !i.task.mode && !i.task.owner && !i.start)
      ? "未指派"
      : items.every((i) => !i.start)
        ? "未排期"
        : "排期不完整";
    return { ...dates, label, tone: "waiting" };
  }
  if (conflict) return { ...dates, label: "有冲突", tone: "risk" };
  if (
    items.some(
      (i) =>
        forecastDue(i.task, i.end) > i.project.to || i.start < i.project.from,
    )
  )
    return { ...dates, label: "超周期", tone: "risk" };
  if (items.some((i) => !i.task.mode && !i.task.owner))
    return { ...dates, label: "待分配", tone: "waiting" };
  if (due < now) return { ...dates, label: "已逾期 · 待确认", tone: "waiting" };
  if (due === now) return { ...dates, label: "今日到期", tone: "waiting" };
  if (items.some((i) => i.start <= now))
    return { ...dates, label: "计划进行中", tone: "active" };
  return { ...dates, label: "待开始", tone: "booked" };
}

export function detailSpan(
  start: string,
  end: string,
  currentCount: number,
): Span {
  const length = diff(end, start) + 1;
  const count = Math.max(
    3,
    Math.min(Math.floor(currentCount * 0.65), Math.max(7, length + 4)),
  );
  const margin = Math.max(0, Math.floor((count - length) / 2));
  return shiftSpan({ first: start, count }, -margin);
}

export function withinPeriod(
  span: Span,
  period: Span,
  clipMonth = false,
): Span {
  if (clipMonth) {
    const offset = diff(span.first, period.first);
    const left = Math.max(0, offset);
    const right = Math.min(offset + span.count, period.count);
    if (right > left)
      return { first: add(period.first, left), count: right - left };
  }
  const count = Math.min(span.count, period.count);
  const offset = clamp(diff(span.first, period.first), 0, period.count - count);
  return { first: add(period.first, offset), count };
}
