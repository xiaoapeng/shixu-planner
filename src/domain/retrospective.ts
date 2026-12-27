import {
  add,
  analyze,
  fmt,
  forecastDue,
  week,
  workdayDelta,
  type Data,
  type Item,
} from "./plan.ts";
import { indexTree } from "./tree.ts";
import { baselineNode, deriveBaseline } from "./baselines.ts";
import type { LedgerEntry, Progress } from "./execution.ts";

const labels = {
  development: "开发与联调",
  repair: "问题修复",
  overhead: "公共投入",
};
type Stage = keyof typeof labels;
type Totals = Record<Stage, number>;
const empty = (): Totals => ({ development: 0, repair: 0, overhead: 0 });
const sum = (entries: LedgerEntry[]) =>
  entries.length ? fmt(entries.reduce((n, e) => n + e.days, 0)) : null;
function effort(i: Item): Totals {
  const repair = i.task.delivery?.repair ?? 0;
  return i.overhead
    ? { ...empty(), overhead: i.task.days }
    : { ...empty(), development: fmt(i.task.days - repair), repair };
}
function scope(data: Data, id: string) {
  const project = data.projects.find((p) => p.id === id);
  if (!project) throw Error("所选版本不含当前项目");
  const items = analyze({ ...data, projects: [project] }).items;
  const totals = empty();
  let days = 0,
    unknown = 0,
    unscheduled = 0;
  for (const item of items.values()) {
    const amounts = effort(item);
    for (const stage of Object.keys(totals) as Stage[])
      totals[stage] = fmt(totals[stage] + amounts[stage]);
    days += item.task.days;
    if (!item.end) unscheduled += item.task.days;
    if (item.task.mode === "unknown") unknown++;
  }
  return {
    project,
    items,
    totals,
    days: fmt(days),
    unknown,
    unscheduled: fmt(unscheduled),
  };
}
function progress(items: Item[], released: boolean) {
  let done = 0,
    doneDays = 0,
    days = 0;
  for (const { task } of items) {
    const weight = fmt(
      task.days - (released ? (task.delivery?.repair ?? 0) : 0),
    );
    days += weight;
    if (released ? task.delivery?.actual : task.actual) {
      done++;
      doneDays += weight;
    }
  }
  return {
    done,
    count: items.length,
    days: fmt(days),
    doneDays: fmt(doneDays),
  };
}
// A change of hierarchy is not a scope change. Match each old budget once,
// even when several new leaves share the former leaf's commitment.
function matchScope(
  current: ReturnType<typeof scope>,
  base: ReturnType<typeof scope> | null,
  snapshot?: Data,
) {
  const dates = snapshot && deriveBaseline(snapshot, current.project, 0);
  const oldTree = base && indexTree(base.project);
  const claimed = new Set<string>();
  const matches = new Map<string, Item[]>();
  for (const [id, item] of current.items) {
    const node = !item.overhead ? baselineNode(dates, id) : undefined;
    const source = item.overhead ? id : node?.source;
    const old = source ? base?.items.get(source) : undefined;
    if (
      old &&
      !!old.overhead === !!item.overhead &&
      !claimed.has(old.task.id)
    ) {
      matches.set(id, [old]);
      claimed.add(old.task.id);
    }
  }
  // If a parent absorbed several former leaves, never steal a budget from
  // another surviving branch, including a leaf moved outside this parent.
  if (base && oldTree)
    for (const [id, item] of current.items) {
      if (
        item.overhead ||
        matches.has(id) ||
        baselineNode(dates, id)?.relation !== "merged"
      )
        continue;
      const former: Item[] = [];
      for (const task of oldTree.byId.get(id)?.leaves ?? []) {
        const old = base.items.get(task.id);
        if (old && !claimed.has(task.id)) {
          former.push(old);
          claimed.add(task.id);
        }
      }
      if (former.length) matches.set(id, former);
    }
  return { dates, matches, claimed };
}

function compareDate(
  baseline: string | undefined,
  expected: string | undefined,
  actual: string | undefined,
  snapshot?: Data,
  forecast = expected,
) {
  const due = actual || forecast;
  return {
    baseline,
    expected,
    forecast,
    actual,
    delta:
      baseline && due && snapshot
        ? workdayDelta(baseline, due, snapshot.calendar)
        : null,
  };
}

// Plan revisions use their own calendars. Independent ledger entries survive
// reassignment and scope removal. Missing is distinct from a confirmed zero.
export function reviewProject(
  data: Data,
  id: string,
  ledger: LedgerEntry[],
  baseline?: Data,
  feedback: Progress[] = [],
) {
  const current = scope(data, id),
    base = baseline ? scope(baseline, id) : null;
  const { dates, matches, claimed } = matchScope(current, base, baseline);
  const entries = ledger.filter((e) => e.project === id);
  const records = new Map<string, LedgerEntry[]>();
  for (const entry of entries) {
    const group = records.get(entry.task) ?? [];
    group.push(entry);
    records.set(entry.task, group);
  }
  const actual = sum(entries);
  let added = 0,
    removed = 0,
    outside = 0,
    missing = 0;
  const rows = [
    ...new Set([
      ...current.items.keys(),
      ...[...(base?.items.keys() ?? [])].filter((id) => !claimed.has(id)),
      ...records.keys(),
    ]),
  ].map((key) => {
    const item = current.items.get(key),
      originals = matches.get(key),
      old = item
        ? originals?.[0]
        : !claimed.has(key)
          ? base?.items.get(key)
          : undefined,
      node = item && !item.overhead ? baselineNode(dates, key) : undefined,
      logs = records.get(key) ?? [];
    const relation =
      node?.relation ?? (base && item && !old ? "added" : undefined);
    const total = sum(logs);
    if (base && item && relation === "added") added += item.task.days;
    if (!item && old) removed += old.task.days;
    if (!item) outside += total ?? 0;
    const costs = item ? effort(item) : empty();
    const pending = (Object.keys(labels) as Stage[]).filter(
      (k) => costs[k] > 0 && !logs.some((l) => l.stage === k),
    );
    missing += pending.length;
    return {
      id: key,
      name: item?.task.name ?? old?.task.name ?? logs[0].title,
      item,
      old,
      relation,
      source: node?.source,
      baselineDays: originals
        ? fmt(originals.reduce((sum, i) => sum + i.task.days, 0))
        : old?.task.days,
      release: item?.task.delivery
        ? compareDate(
            node?.release,
            item.release,
            item.task.delivery.actual,
            baseline,
          )
        : undefined,
      delivery:
        item && !item.overhead
          ? compareDate(
              node?.due,
              item.end,
              item.task.actual,
              baseline,
              forecastDue(item.task, item.end),
            )
          : undefined,
      logs,
      actual: total,
      pending: pending.map((k) => labels[k]),
    };
  });
  // Two late gates or multiple split children still represent one promise.
  const compared = new Set<string>();
  const late = new Set<string>();
  for (const row of rows) {
    if (!row.source) continue;
    for (const date of [row.delivery, row.release]) {
      if (date?.delta == null) continue;
      compared.add(row.source);
      if (date.delta > 0) late.add(row.source);
    }
  }
  const tasks = [...current.items.values()].filter((i) => !i.overhead);
  const release = progress(
    tasks.filter((i) => i.task.delivery),
    true,
  );
  const delivered = progress(tasks, false);
  const stages = (Object.keys(labels) as Stage[]).map((key) => ({
    key,
    label: labels[key],
    planned: current.totals[key],
    base: base?.totals[key],
    actual: sum(entries.filter((e) => e.stage === key)),
  }));
  const deliveredOn = current.project.review?.actual;
  const deliveryDelta =
    base && baseline && deliveredOn
      ? workdayDelta(base.project.to, deliveredOn, baseline.calendar)
      : null;
  const canVerify =
    !!deliveredOn &&
    actual !== null &&
    !current.unknown &&
    !missing &&
    delivered.done === delivered.count;
  const variance =
    base && !base.unknown && canVerify && actual !== null
      ? fmt(actual - base.days)
      : null;
  const timing = tasks.map((i) => forecastDue(i.task, i.end));
  // Keep excess development separate from the as-yet unspent repair reserve.
  const remainingById = new Map(feedback.map((p) => [p.task, p.remaining]));
  let remaining = 0,
    incomplete = current.unknown > 0;
  for (const { item, logs, pending } of rows) {
    if (!item || item.task.mode) continue;
    const { task } = item;
    if (task.actual || (item.overhead && deliveredOn)) {
      if (pending.length) incomplete = true;
      continue;
    }
    if (task.delivery?.actual && !logs.some((e) => e.stage === "development"))
      incomplete = true;
    const reported = remainingById.get(task.id);
    if (reported !== undefined && !item.overhead) {
      remaining += reported;
      continue;
    }
    const budget = effort(item);
    for (const key of Object.keys(labels) as Stage[]) {
      if (key === "development" && task.delivery?.actual) continue;
      const used = sum(logs.filter((e) => e.stage === key)) ?? 0;
      remaining += Math.max(0, budget[key] - used);
    }
  }
  const estimate = incomplete ? null : fmt((actual ?? 0) + remaining);
  const forecast =
    timing.length && timing.every(Boolean) ? timing.sort().at(-1) : undefined;
  return {
    current,
    base,
    entries,
    rows,
    compared: compared.size,
    late: late.size,
    actual,
    missing,
    added: fmt(added),
    removed: fmt(removed),
    outside: fmt(outside),
    stages,
    release,
    delivered,
    deliveredOn,
    deliveryDelta,
    variance,
    canVerify,
    forecast,
    estimate,
    remaining: fmt(remaining),
  };
}
export type Retrospective = ReturnType<typeof reviewProject>;
export type Period = "day" | "week" | "month";
export function trend(r: Retrospective, period: Period, cumulative: boolean) {
  const map = new Map<
    string,
    { date: string; base: number; current: number; actual: number | null }
  >();
  function push(day: string, key: "base" | "current" | "actual", days: number) {
    const date =
      period === "week"
        ? add(day, -((week(day) + 6) % 7))
        : period === "month"
          ? day.slice(0, 7)
          : day;
    const row = map.get(date) ?? { date, base: 0, current: 0, actual: null };
    row[key] = fmt((row[key] ?? 0) + days);
    map.set(date, row);
  }
  for (const k of ["base", "current"] as const)
    for (const i of r[k]?.items.values() ?? [])
      for (const s of i.slots) push(s.day, k, s.load);
  for (const e of r.entries) push(e.day, "actual", e.days);
  const result = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (cumulative)
    for (let i = 1; i < result.length; i++)
      for (const k of ["base", "current", "actual"] as const)
        if (result[i][k] !== null || result[i - 1][k] !== null)
          result[i][k] = fmt((result[i][k] ?? 0) + (result[i - 1][k] ?? 0));
  return result;
}
