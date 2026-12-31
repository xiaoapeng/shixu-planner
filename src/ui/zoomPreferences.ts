import { diff, type Calendar } from "../domain/plan.ts";
import { dateWindow, shiftSpan, type Span } from "../domain/timeline.ts";

// Never persist calendar dates, project IDs or any part of a plan. A custom
// zoom records visible columns so different calendars can share the scale.
const options = {
  schedule: { presets: ["日", "月", "全局"], max: 36525 },
  workload: { presets: ["双周", "月"], max: 62 },
  studio: { presets: ["日", "周", "月", "全局"], max: 36525 },
  allocation: { presets: [], max: 14 },
  repair: { presets: [], max: 10 },
} as const;
type Page = keyof typeof options;
export type ZoomValue<P extends Page> =
  | (typeof options)[P]["presets"][number]
  | number;

function key(viewer: string, page: Page) {
  return "sx-zoom:" + JSON.stringify([viewer, page]);
}

function parse<P extends Page>(
  page: P,
  value: string | null,
): ZoomValue<P> | undefined {
  if (!value) return;
  const { presets, max } = options[page];
  if (presets.some((name) => name === value)) return value as ZoomValue<P>;
  if (!/^\d{1,5}$/.test(value)) return;
  const columns = Number(value);
  if (columns >= 3 && columns <= max) return columns;
}

export function readZoom<P extends Page>(
  viewer: string,
  page: P,
  session?: string,
) {
  if (!viewer) return;
  try {
    const saved = localStorage.getItem(key(viewer, page));
    if (saved !== null) return parse(page, saved);
  } catch {
    // A private browser profile may still allow the old tab setting.
  }
  if (
    page !== "studio" ||
    !session?.startsWith("sx-studio-[" + JSON.stringify(viewer) + ",")
  )
    return;
  try {
    const legacy = "sx-zoom:" + session;
    const value = parse(page, sessionStorage.getItem(legacy));
    if (value !== undefined && writeZoom(viewer, page, value))
      sessionStorage.removeItem(legacy);
    return value;
  } catch {
    return;
  }
}

export function writeZoom<P extends Page>(
  viewer: string,
  page: P,
  value: ZoomValue<P> | undefined,
) {
  if (!viewer) return false;
  try {
    if (value === undefined) localStorage.removeItem(key(viewer, page));
    else if (parse(page, String(value)) !== undefined)
      localStorage.setItem(key(viewer, page), String(value));
    else return false;
    return true;
  } catch {
    // An optional display preference must never block editing or saving.
    return false;
  }
}

export function restoreSpan(
  start: string,
  columns: number,
  calendar: Calendar | null,
  maxDays: number,
): Span {
  const cap = Math.min(columns, maxDays);
  if (!calendar) return shiftSpan({ first: start, count: cap }, 0);
  const { step, visible } = dateWindow({ first: start, count: 1 }, calendar);
  const end = step(start, cap - Number(visible(start)));
  const first =
    end === "2099-12-31" ? step(end, Number(visible(end)) - cap) : start;
  return shiftSpan(
    { first, count: Math.min(diff(end, first) + 1, maxDays) },
    0,
  );
}
