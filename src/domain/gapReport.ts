import { duplicateNames, displayName } from "./names.ts";
import { baselineNode, projectBaseline } from "./baselines.ts";
import { reserved } from "./delivery.ts";
import { phaseRanges } from "./overhead.ts";
import {
  add,
  capacity,
  fmt,
  forecastDue,
  key,
  work,
  type Item,
  type Model,
  type Person,
  type Project,
  type State,
} from "./plan.ts";
import { dependencyGraph } from "./relations.ts";
import { itemRole } from "./resourceReport.ts";
import { normalized } from "./staffing.ts";

export type GapStats = {
  conflict: number;
  shortage: number;
  gap: number;
  unassigned: number;
  unknownRole: number;
  undated: number;
  noCommitment: number;
  unknown: number;
};
export type GapLine = {
  kind: Exclude<keyof GapStats, "gap">;
  item: Item;
  day: string;
  days: number;
  role: string;
  person: string;
  detail: string;
};
export type GapPhase = {
  id: string;
  name: string;
  from: string;
  to: string;
  total: GapStats;
  lines: GapLine[];
};
export type GapProject = {
  project: Project;
  total: GapStats;
  phases: GapPhase[];
};
export type GapReport = { total: GapStats; projects: GapProject[] };

const cents = (value: number) => Math.round(value * 100);
const stats = (): GapStats => ({
  conflict: 0,
  shortage: 0,
  gap: 0,
  unassigned: 0,
  unknownRole: 0,
  undated: 0,
  noCommitment: 0,
  unknown: 0,
});
export function isUnassigned(kind: GapLine["kind"]) {
  return kind === "shortage" || kind === "unknownRole" || kind === "unassigned";
}
export function isGap(kind: GapLine["kind"]) {
  return kind === "conflict" || isUnassigned(kind);
}
export function gapTotals(lines: GapLine[]): GapStats {
  const total = stats();
  for (const line of lines) count(total, line);
  return total;
}
function count(total: GapStats, { kind, days }: GapLine) {
  if (kind === "noCommitment" || kind === "unknown") {
    total[kind]++;
    return;
  }
  total[kind] = fmt(total[kind] + days);
  if (kind === "shortage" || kind === "unknownRole")
    total.unassigned = fmt(total.unassigned + days);
  // Spare capacity is an option to investigate, not a staffing commitment.
  total.gap = fmt(total.conflict + total.unassigned);
}

function phase(id: string, name: string, from = "", to = ""): GapPhase {
  return { id, name, from, to, total: stats(), lines: [] };
}
function partition(project: Project) {
  const phases = phaseRanges(project).map((p) =>
    phase(p.id, p.name, p.from, p.to),
  );
  const before = phase(":before", "项目开始前"),
    after = phase(":after", "项目结束后"),
    undated = phase(":undated", "未排期");
  const other = phase(
    ":other",
    "未划分阶段",
    project.from,
    phases.length ? add(phases[0].from, -1) : project.to,
  );
  function at(day: string) {
    if (!day) return undated;
    const outside =
      day < project.from ? before : day > project.to ? after : null;
    if (outside) {
      if (!outside.from || outside.from > day) outside.from = day;
      if (outside.to < day) outside.to = day;
      return outside;
    }
    // Last phase whose start is at or before the date.
    let low = 0,
      high = phases.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (phases[mid].from <= day) low = mid + 1;
      else high = mid;
    }
    return phases[low - 1] ?? other;
  }
  const result: GapProject = {
    project,
    total: stats(),
    phases: [before, other, ...phases, after, undated],
  };
  return { at, result };
}

type Booking = { item: Item; amount: number };
// Largest remainders in hundredths. Distribute by project first so a split
// into several leaves never wins or loses a project's rounding remainder.
function distribute<T extends { amount: number; id: string }>(
  rows: T[],
  value: number,
  apply: (row: T, share: number) => void,
) {
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  if (value <= 0 || value >= total) {
    for (const r of rows) apply(r, value <= 0 ? 0 : r.amount);
    return;
  }
  let left = value;
  const parts = rows.map((row) => {
    const exact = value * row.amount;
    const base = Math.floor(exact / total);
    left -= base;
    return { row, base, remainder: exact % total };
  });
  parts.sort(
    (a, b) => b.remainder - a.remainder || (a.row.id < b.row.id ? -1 : 1),
  );
  for (const { row, base } of parts) apply(row, base + Number(left-- > 0));
}
function apportion(
  rows: Booking[],
  value: number,
  apply: (row: Booking, share: number) => void,
) {
  const groups = new Map<
    string,
    { id: string; amount: number; items: (Booking & { id: string })[] }
  >();
  for (const row of rows) {
    const id = row.item.project.id;
    const p = groups.get(id) ?? { id, amount: 0, items: [] };
    p.amount += row.amount;
    p.items.push({ ...row, id: row.item.task.id });
    groups.set(id, p);
  }
  distribute([...groups.values()], value, (p, n) =>
    distribute(p.items, n, apply),
  );
}

export function gapReport(
  s: Pick<State, "data" | "baselines">,
  m: Model,
  scope?: ReadonlySet<string>,
): GapReport {
  const { projects, calendar } = s.data;
  const graph = dependencyGraph(projects);
  const repeated = duplicateNames(m.people.values());
  const peopleNames = new Map(
    Array.from(m.people.values(), (p) => [p.id, displayName(p, repeated)]),
  );
  const reports = new Map(projects.map((p) => [p.id, partition(p)]));
  const total = stats();
  function emit(
    item: Item,
    kind: GapLine["kind"],
    day: string,
    amount: number,
    detail: string,
  ) {
    // Filter only after apportionment. A branch must not claim another
    // project's spare capacity or inherit its share of an overload.
    if (scope && !scope.has(item.task.id)) return;
    const { at, result } = reports.get(item.project.id)!;
    const bucket = at(day);
    const line: GapLine = {
      item,
      kind,
      day,
      days: amount / 100,
      role: itemRole(item, m),
      person: peopleNames.get(item.task.owner) ?? "",
      detail,
    };
    bucket.lines.push(line);
    count(bucket.total, line);
    count(result.total, line);
    count(total, line);
  }

  // analyze has already applied custom calendars, windows and released slots.
  for (const { person, day, items, used, limit } of m.conflicts) {
    const open = items
      .filter((x) => !x.item.task.actual)
      .map(({ item, load }) => ({ item, amount: cents(load) }));
    if (!open.length) continue;
    const movable = open.reduce((sum, r) => sum + r.amount, 0);
    const done = cents(used) - movable;
    const over = Math.min(movable, cents(used) - cents(limit));
    const names = [...new Set(items.map((x) => x.item.project.name))];
    const detail =
      person.name +
      " 当日共排 " +
      used +
      " 人日" +
      (done ? "（已完成占用 " + done / 100 + " 人日）" : "") +
      "，可用 " +
      limit +
      " 人日，需协调 " +
      over / 100 +
      " 人日。涉及 " +
      names.join("、");
    apportion(open, over, ({ item }, n) => {
      if (n) emit(item, "conflict", day, n, detail);
    });
  }

  const roles = new Map<string, Person[]>();
  for (const p of m.people.values()) {
    const role = normalized(p.role ?? "");
    if (!role) continue;
    if (!roles.has(role)) roles.set(role, []);
    roles.get(role)!.push(p);
  }
  const pending = new Map<string, Map<string, Booking[]>>();
  for (const item of m.items.values()) {
    const { task, project, end } = item;
    if (task.actual) continue;
    if (task.mode === "unknown") {
      emit(item, "unknown", "", 0, "工作量尚未估算，未计入人力缺口");
      continue;
    }
    if (!item.overhead && task.start) {
      const due = end ? forecastDue(task, end) : "";
      const promised =
        baselineNode(projectBaseline(s, project), task.id)?.due ||
        graph.milestones(task.id).length ||
        graph.deadlines(task.id, calendar).length;
      if (!due || !promised)
        emit(
          item,
          "noCommitment",
          due || task.start,
          0,
          due
            ? "预计交期 " + due + "，未指定项目基线交期、里程碑或阶段截止"
            : "已填写开始日 " + task.start + "，无法推算预计交期",
        );
    }
    if (task.mode) continue;
    if (!end) {
      const remainder =
        cents(task.days) -
        item.slots.reduce((sum, r) => sum + cents(r.load), 0);
      if (remainder > 0)
        emit(
          item,
          "undated",
          "",
          remainder,
          "没有可分摊日期的预算，未计入人力缺口",
        );
    }
    if (task.owner) continue;
    const role = normalized(itemRole(item, m));
    for (const { day, load } of item.slots) {
      if (!load || !reserved(task, item.release, day) || !work(day, calendar))
        continue;
      if (!role) {
        emit(
          item,
          "unknownRole",
          day,
          cents(load),
          "岗位待确认，未指派投入已全额计入缺口",
        );
        continue;
      }
      if (!pending.has(role)) pending.set(role, new Map());
      const dates = pending.get(role)!;
      if (!dates.has(day)) dates.set(day, []);
      dates.get(day)!.push({ item, amount: cents(load) });
    }
  }
  for (const [role, dates] of pending) {
    const people = roles.get(role) ?? [];
    for (const [day, bookings] of dates) {
      const free = people.reduce(
        (sum, p) =>
          sum +
          Math.max(
            0,
            cents(capacity(p, day)) -
              cents(m.cells.get(key(p.id, day))?.used ?? 0),
          ),
        0,
      );
      const demand = bookings.reduce((sum, r) => sum + r.amount, 0);
      const shortage = Math.max(0, demand - free);
      const detail =
        "当日全组同岗位未指派 " +
        demand / 100 +
        " 人日，余量 " +
        free / 100 +
        " 人日" +
        (shortage
          ? "，余量不足 " + shortage / 100 + " 人日"
          : "，可优先核对同岗人选");
      apportion(bookings, shortage, ({ item, amount }, n) => {
        if (n) emit(item, "shortage", day, n, detail);
        if (amount > n) emit(item, "unassigned", day, amount - n, detail);
      });
    }
  }
  return {
    total,
    projects: [...reports.values()].map(({ result }) => {
      result.phases = result.phases.filter(
        (p) => !p.id.startsWith(":") || p.lines.length,
      );
      for (const p of result.phases)
        p.lines.sort(
          (a, b) =>
            a.day.localeCompare(b.day) ||
            a.item.task.id.localeCompare(b.item.task.id),
        );
      return result;
    }),
  };
}
