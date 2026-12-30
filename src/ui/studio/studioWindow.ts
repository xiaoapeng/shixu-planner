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
    const start = monthSpan(anchor, -1).first;
    const end = monthSpan(anchor, 1);
    return { first: start, count: diff(end.first, start) + end.count };
  }
  const span = centred(anchor, scale === "日" ? 7 : 35);
  // A day revealed by an entirely closed overview must remain selectable
  // even if the centred week also contains working days from another month.
  return scale === "日" && calendar && !work(anchor, calendar)
    ? { ...span, natural: true }
    : span;
}

export type StudioSpan = Span & { natural?: boolean };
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
  return {
    ...win,
    closed,
    first: span.first,
    last: add(span.first, span.count - 1),
    pan: (steps: number) => preserve(win.pan(steps)),
    zoom: (...args: Parameters<typeof win.zoom>) => {
      const [dir, ratio, , fit, magnification] = args;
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
        const columns = studioColumnCount(fit, calendar);
        const current = win.dates.length;
        if (current >= columns) return span;
        const next = zoomCells(current, dir, ratio, columns, 3, magnification);
        if (next.count === current) return span;
        if (next.count === columns) return fit;
        // Keep the step in working columns even if it spans more natural
        // days than the project. At the calendar limits fall back to fit.
        const first = win.at(next.delta);
        const last = win.at(next.delta + next.count - 1);
        const result = { first, count: diff(last, first) + 1 };
        return studioColumnCount(result, calendar) === next.count
          ? result
          : fit;
      }
      return preserve(win.zoom(...args));
    },
  };
}

// At overview scale a pixel can span several dates. Rounded tap coordinates
// and the minimum bar width can put a hit just beyond either end.
export function intervalDay(
  win: ReturnType<typeof studioWindow>,
  start: string,
  end: string,
  cell: number,
  x?: number,
) {
  if (x === undefined) return start < win.first ? win.dates[0] : start;
  const column = Math.max(
    0,
    Math.min(win.dates.length - 1, Math.floor(x / cell)),
  );
  const day = win.dates[column];
  return day < start ? start : day > end ? end : day;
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
  const size = Math.min(width, Math.max(5, (b - a) * cell - 2 * gap));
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
