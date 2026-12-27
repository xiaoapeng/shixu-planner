import {
  add,
  validDate,
  work,
  type Calendar,
  type Mark,
  type Project,
} from "../domain/plan.ts";

export type MarkerKind = "phase" | "mark";
export type MarkerBatch = Record<MarkerKind, Mark[]>;

// Dates are suggestions only. Users can explicitly choose a non-working day.
export function suggestDate(
  kind: MarkerKind,
  p: Project,
  rows: Mark[],
  cal: Calendar,
) {
  const last = rows.at(-1)?.date;
  const end = kind === "phase" ? p.to : "2099-12-31";
  if (!validDate(p.from) || !validDate(end) || (last && !validDate(last)))
    return "";
  const used = new Set(
    kind === "phase" ? [...p.phases, ...rows].map((v) => v.date) : [],
  );
  let first = last ? add(last, 1) : p.from;
  if (kind === "phase" && first < p.from) first = p.from;
  let fallback = "";
  for (let day = first; day <= end; day = add(day, 1)) {
    if (used.has(day)) continue;
    if (work(day, cal)) return day;
    fallback ||= day;
  }
  return fallback;
}
export function readyMarkers(rows: Mark[]) {
  return rows
    .filter((v) => v.name.trim())
    .map((v) => ({ ...v, name: v.name.trim() }));
}
export function markerError(
  kind: MarkerKind,
  p: Project,
  rows: Mark[],
  row: Mark,
) {
  if (!row.name.trim()) return "";
  if (!validDate(row.date)) return "请选择有效日期";
  if (kind === "phase") {
    if (row.date < p.from || row.date > p.to) return "阶段起点须在项目周期内";
    const existing = p.phases.find((v) => v.date === row.date);
    if (existing) return "当天已有阶段「" + existing.name + "」";
    if (
      rows.some((v) => v.id !== row.id && v.date === row.date && v.name.trim())
    )
      return "阶段起点不能重复，请为每个阶段选择不同日期";
  }
  return "";
}

// Clipboard text from spreadsheets is tab-separated. Reject the entire
// paste on a malformed row so a partial list cannot masquerade as complete.
export function parseMarkers(text: string) {
  const rows: { name: string; date?: string }[] = [];
  for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
    if (!line.trim()) continue;
    const [name, raw, extra] = line.split("\t").map((v) => v.trim());
    const where = "第 " + (index + 1) + " 行";
    if (extra !== undefined) return where + "只支持名称和日期两列";
    if (!name || name.length > 80) return where + "名称须为 1–80 字";
    if (!raw) {
      rows.push({ name });
      continue;
    }
    const parts = /^(20\d{2})[-/](\d{1,2})[-/](\d{1,2})$/.exec(raw);
    const date = parts
      ? parts[1] +
        "-" +
        parts[2].padStart(2, "0") +
        "-" +
        parts[3].padStart(2, "0")
      : "";
    if (!validDate(date)) return where + "日期无效，请用 2027-01-08 这样的格式";
    rows.push({ name, date });
  }
  return rows;
}
