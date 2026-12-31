import {
  add,
  diff,
  work,
  workdayDelta,
  type Calendar,
} from "../../domain/plan.ts";
import type { Box } from "./studioWires.ts";
import {
  dateWindow,
  monthSpan,
  shiftSpan,
  zoomCells,
  type Span,
} from "../../domain/timeline.ts";

export const studioScales = ["日", "周", "月", "全局"] as const;
export type StudioScale = (typeof studioScales)[number];

export function centred(day: string, count: number) {
  return shiftSpan({ first: day, count }, -Math.floor(count / 3));
}

export function studioPreset(
  scale: StudioScale,
  anchor: string,
  fit: Span,
  calendar: Calendar | null = null,
): StudioSpan {
  if (scale === "全局") return fit;
  if (scale === "月") {
    // Clamp the window as a whole. At either calendar limit the target
    // can be the first or last month instead of the middle one.
    const start = monthSpan(anchor, -1);
    const end = monthSpan(start.first, 2);
    const first = monthSpan(end.first, -2).first;
    return { first, count: diff(end.first, first) + end.count };
  }
  const span = centred(anchor, scale === "日" ? 7 : 35);
  // A day revealed by an entirely closed overview must remain selectable
  // even if the centred week also contains working days from another month.
  return scale === "日" && calendar && !work(anchor, calendar)
    ? { ...span, natural: true }
    : span;
}

export type StudioSpan = Span & { natural?: boolean; panOrigin?: Span };

// A chosen zoom is either a named calendar period or a number of screen
// columns. It contains no dates, selection or scheduling instructions.
export type StudioZoomLevel = StudioScale | number;

export function studioAtZoom(
  level: StudioZoomLevel,
  day: string,
  fit: Span,
  calendar: Calendar | null,
): StudioSpan {
  if (level === "全局" || level === "月")
    return studioPreset(level, day, fit, calendar);
  if (typeof level !== "number" || !calendar) {
    const count = level === "日" ? 7 : level === "周" ? 35 : level;
    return shiftSpan({ first: day, count }, -Math.floor(count / 2));
  }
  // Wheel zoom is measured in working days. Preserve the same pixel scale
  // across weekends and different calendars instead of copying a date span.
  const { step, visible } = dateWindow({ first: day, count: 1 }, calendar);
  const before = Math.floor(level / 2);
  let first = step(day, -before);
  let last = step(day, level - before - Number(visible(day)));
  if (first === "2000-01-01") last = step(first, level - Number(visible(first)));
  else if (last === "2099-12-31") first = step(last, Number(visible(last)) - level);
  return { first, count: diff(last, first) + 1 };
}

// The whole-project view can grow to include placements. Opening a panel
// hides the current ghost, but must not zoom into the resulting shorter plan.
export function includeStudioFit(span: StudioSpan, fit: Span): StudioSpan {
  const first = fit.first < span.first ? fit.first : span.first;
  const count = Math.max(
    diff(span.first, first) + span.count,
    diff(fit.first, first) + fit.count,
  );
  return first === span.first && count === span.count
    ? span
    : { ...span, first, count };
}

export function studioColumnCount(
  { first, count }: Span,
  calendar: Calendar | null,
) {
  if (!calendar) return count;
  const last = add(first, count - 1);
  // An entirely closed range uses natural dates, just like studioWindow.
  return (
    workdayDelta(first, last, calendar) + Number(work(first, calendar)) || count
  );
}

export function studioWindow(span: StudioSpan, calendar: Calendar | null) {
  let win = dateWindow(span, span.natural ? null : calendar);
  // Even an entirely closed month must have a navigable calendar.
  const closed = !win.dates.length;
  if (closed) win = dateWindow(span, null);
  // Preserve the fallback on subsequent gestures. Reapplying the workday
  // filter as soon as one working day comes into view would lose the anchor.
  const preserve = (next: Span): StudioSpan =>
    closed || span.natural ? { ...next, natural: true } : next;
  const last = add(span.first, span.count - 1);
  // All overshoots during a swipe share the same reachable end columns.
  let rightAtMin: string | undefined, leftAtMax: string | undefined;
  function pan(steps: number): StudioSpan {
    if (!steps) return span;
    if (!calendar || closed || span.natural) {
      const next = preserve(win.pan(steps));
      // Showing weekends temporarily must not discard the workday origin.
      return span.panOrigin ? { ...next, panOrigin: span.panOrigin } : next;
    }
    const lastColumn = win.dates.length - 1;
    let left = win.at(steps);
    let right = win.at(steps + lastColumn);
    // At a year limit fill from the reachable edge in working columns.
    // Retaining the previous natural duration can add an unrelated weekend.
    if (steps < 0 && left === "2000-01-01") {
      if (!win.visible(left)) left = win.step(left, 1);
      if (left === win.dates[0]) return span;
      right = rightAtMin ??= win.step(left, lastColumn);
    } else if (steps > 0 && right === "2099-12-31") {
      if (!win.visible(right)) right = win.step(right, -1);
      if (right === win.dates[lastColumn]) return span;
      left = leftAtMax ??= win.step(right, -lastColumn);
    }
    const next = { first: left, count: diff(right, left) + 1 };
    // A calendar update may have hidden a new boundary since the last pan.
    // Remember that exact range, even if a previous pan had its own origin.
    if (win.dates[0] !== span.first || win.dates[lastColumn] !== last)
      return { ...next, panOrigin: { first: span.first, count: span.count } };
    const origin = span.panOrigin;
    if (!origin) return next;
    // Only the two margins can differ. Check their nearest working days
    // against the current calendar, without enumerating unrelated overrides.
    const end = add(origin.first, origin.count - 1);
    if (
      left >= origin.first &&
      right <= end &&
      (left === origin.first ||
        (!win.visible(origin.first) && win.step(origin.first, 1) === left)) &&
      (right === end || (!win.visible(end) && win.step(end, -1) === right))
    )
      return origin;
    return { ...next, panOrigin: origin };
  }
  return {
    ...win,
    closed,
    first: span.first,
    last,
    pan,
    zoom: (
      dir: number,
      ratio: number,
      limit: number,
      fit?: Span,
      magnification?: number,
      fitColumns?: number,
    ) => {
      // Four visible weekdays straddling a weekend can span more calendar
      // days than the whole five-day project. Still allow zooming out to fit.
      if (
        dir < 0 &&
        fit &&
        calendar &&
        !closed &&
        !span.natural &&
        magnification !== 1
      ) {
        const columns = fitColumns ?? studioColumnCount(fit, calendar);
        const current = win.dates.length;
        if (current >= columns) return span;
        const next = zoomCells(current, dir, ratio, columns, 3, magnification);
        if (next.count === current) return span;
        if (next.count === columns) return fit;
        // Keep the step in working columns even if it spans more natural
        // days than the project. At the calendar limits fall back to fit.
        const first = win.at(next.delta);
        const endIndex = next.delta + next.count - 1;
        const last = win.at(endIndex);
        // at() repeats the boundary when clamped. An invisible boundary
        // cannot supply a column even on the first overshoot.
        if (
          (first === "2000-01-01" &&
            (!win.visible(first) || win.at(next.delta + 1) === first)) ||
          (last === "2099-12-31" &&
            (!win.visible(last) || win.at(endIndex - 1) === last))
        )
          return fit;
        return { first, count: diff(last, first) + 1 };
      }
      return preserve(win.zoom(dir, ratio, limit, fit, magnification));
    },
  };
}

const minBarWidth = 5;

// A pixel can span several dates in overview. Use the same bar bounds as
// the renderer, including the minimum width and clamping at the axis edges.
export function intervalDay(
  win: ReturnType<typeof studioWindow>,
  start: string,
  end: string,
  cell: number,
  x?: number,
) {
  const within = (day: string) => (day < start ? start : day > end ? end : day);
  const first = start < win.first ? within(win.dates[0]) : start;
  if (x === undefined) return first;
  const bar = rowInterval(win, start, end, cell);
  if (!bar) return first;
  const last = end > win.last ? within(win.dates[win.dates.length - 1]) : end;
  const width = bar.right - bar.x;
  // Leave room for rounding to integer CSS pixels and the wider touch target.
  const edge = Math.min(1.5, width / 3);
  if (x <= bar.x + edge) return first;
  if (x >= bar.right - edge) return last;
  if (bar.right <= bar.x + minBarWidth) {
    const a = win.position(first);
    const b = win.position(last) + Number(win.visible(last));
    const ratio = (x - bar.x) / width;
    if (b <= a) return ratio < 0.5 ? first : last;
    return win.dates[a + Math.floor(ratio * (b - a))];
  }
  return win.dates[Math.floor(x / cell)];
}

// Half-open index range. Use the same date projection as the header and wires.
// A hidden weekend event has a boundary, but does not occupy a working day.
export function rowInterval(
  win: ReturnType<typeof studioWindow>,
  start: string,
  end: string,
  cell: number,
) {
  if (!start || !end)
    return { x: cell * 0.42, right: cell * 0.42 + 76, start: true, end: true };
  if (start > win.last || end < win.first) return null;
  const a = Math.max(0, win.position(start));
  const b = win.position(end) + Number(win.visible(end) && end <= win.last);
  const gap = Math.min(4, cell * 0.18);
  const width = cell * win.dates.length;
  const size = Math.min(width, Math.max(minBarWidth, (b - a) * cell - 2 * gap));
  const x = Math.min(width - size, Math.max(0, ((a + b) * cell - size) / 2));
  return {
    x,
    right: x + size,
    start: start === win.dates[a],
    end: end === win.dates[b - 1],
  };
}

// An actual release or completion may be visible even when the planned bar
// is in a different month. Keep the row and route around its date-jump button.
export function rowGeometry(
  win: ReturnType<typeof studioWindow>,
  start: string,
  end: string,
  cell: number,
  y: number,
): Box {
  const bar = rowInterval(win, start, end, cell);
  if (bar) return { ...bar, y };
  const width = win.dates.length * cell;
  const x = end < win.first ? 0 : Math.max(0, width - 64);
  return {
    x,
    right: Math.min(x + 64, width),
    y,
    start: false,
    end: false,
    outside: true,
  };
}
