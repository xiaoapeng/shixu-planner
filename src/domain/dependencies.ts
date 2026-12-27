import {
  add,
  analyze,
  capacity,
  containers,
  duration,
  forecastDue,
  MAX_WORKDAYS,
  diff,
  key,
  schedule,
  validDate,
  usesCalendarDays,
  work,
  workdayDelta,
  type Calendar,
  type Data,
  type Model,
  type Project,
  type Task,
} from "./plan.ts";

import { developmentCents, repairCurve } from "./delivery.ts";
import {
  dependencyGraph,
  draftProjects,
  type Graph,
  type Node,
  type Rule,
} from "./relations.ts";
export function assertDependencies(p: Project | Project[]) {
  dependencyGraph(Array.isArray(p) ? p : [p]);
}
export function remapPredecessor(
  p: Project,
  id: string,
  replacement: string[],
) {
  for (const n of [...p.features, ...containers(p).flatMap((f) => f.tasks)]) {
    if (!n.predecessors?.some((e) => e.id === id)) continue;
    const refs = n.predecessors.flatMap((e) =>
      e.id === id ? replacement.map((next) => ({ ...e, id: next })) : [e],
    );
    if (refs.length) n.predecessors = refs;
    else delete n.predecessors;
  }
}

function offset(date: string, n: number, cal: Calendar) {
  if (!date || !Number.isSafeInteger(n)) return "";
  let day = date;
  for (let left = Math.abs(n); left > 0; ) {
    day = add(day, Math.sign(n));
    if (!validDate(day)) return "";
    if (work(day, cal)) left--;
  }
  return day;
}

function spanOffset(t: Task, date: string, days: number, cal: Calendar) {
  if (!date) return "";
  if (!usesCalendarDays(t)) return offset(date, days, cal);
  const result = add(date, days);
  return validDate(result) ? result : "";
}

// The inverse of "after N workdays" includes holidays before the first
// counted workday. A Sunday event can still precede a Monday FS start.
function sourceLimit(date: string, lag: number, cal: Calendar) {
  if (!date || !lag) return date;
  const last = work(date, cal) ? date : offset(date, -1, cal);
  const first = offset(last, 1 - lag, cal);
  if (!first) return "";
  const prior = add(first, -1);
  return validDate(prior) ? prior : "";
}

// Invert finish constraints through a natural-day test without assuming
// it spans the same number of workdays after a move. With parallel repair
// the later of two clocks governs delivery. With sequential repair, first
// undo its workday lag, then undo the natural-day test.
function releaseAtFinish(
  t: Task,
  finish: string,
  cal: Calendar,
  lower: boolean,
) {
  if (!finish) return "";
  const d = t.delivery!;
  const round = (day: string) =>
    !day || work(day, cal) ? day : offset(day, lower ? 1 : -1, cal);
  const testStart = (end: string) => {
    if (!end) return "";
    const start = add(end, -d.testDays);
    return validDate(start) ? round(start) : "";
  };
  if (!d.repair) return testStart(finish);
  if (d.strategy === "after") {
    const n = Math.ceil(Math.round(d.repair * 100) / Math.round(t.rate * 100));
    return testStart(
      lower ? offset(round(finish), -n, cal) : sourceLimit(finish, n, cal),
    );
  }
  const n =
    d.strategy === "custom"
      ? (d.profile?.findLastIndex((x) => x > 0) ?? -1) + 1
      : Math.ceil(d.repair);
  const deadline = testStart(finish),
    repair = offset(round(finish), -n, cal);
  return [deadline, repair].sort()[lower ? 0 : 1];
}

function mayEndOnRest(t: Task) {
  return (
    usesCalendarDays(t) ||
    (t.delivery?.unit === "calendar" &&
      (t.delivery.strategy !== "after" || !t.delivery.repair))
  );
}

function firstDate(task: Task, plan: ReturnType<typeof schedule>) {
  return task.mode ? plan.start : (plan.slots[0]?.day ?? "");
}

type Constraint = { rule: Rule; event: string; date: string };
export type DependencyRisk = {
  cause?: Constraint;
  task: Task;
  project: Project;
  rules: Rule[];
  marks: Project["marks"];
  minStart: string;
  minFinish: string;
  predictedFirst: string;
  // First positive effort or the start of a date-only item. Actual delivery takes precedence.
  first: string;
  due: string;
  release: string;
  projectedRelease: string;
  earliest: string | null;
  latest: string;
  next: string;
  slack: number | null;
  status: "关键" | "临近风险" | "有余量" | "待估算" | "待排期" | "已完成";
  violations: { rule: Rule; days: number | null; calendarDays?: number }[];
  violation: number | null;
  projected: string;
  start: string;
  inScope: boolean;
  dependencyDays: number;
  resourceDays: number;
  wait: string;
  blocked: string;
};

export type CascadeOptions = {
  today: string;
  edit: boolean;
  editable?: string[];
  root: string;
  delay: number;
  avoid: boolean;
};

// First release all bookings that must move even without capacity constraints.
// Extra shifts caused by actual waits are added as the chain is traversed.
function capacitySearch(
  m: Model,
  cal: Calendar,
  displaced: Map<string, string>,
) {
  const delta = new Map<string, number>();
  const released = new Set(displaced.keys());
  const assigned = new Map<string, string>();
  const adjust = (t: Task, start: string, sign: number) => {
    if (!t.owner || t.mode) return;
    for (const { day, load } of schedule({ ...t, start }, cal).slots) {
      const k = key(t.owner, day);
      delta.set(k, (delta.get(k) ?? 0) + sign * Math.round(load * 100));
      if (sign > 0) assigned.set(k, t.name);
    }
  };
  for (const id of released) {
    const task = m.items.get(id)!.task;
    adjust(task, task.start, -1);
  }
  return (t: Task, start: string) => {
    if (!t.owner || t.mode) return { start, wait: "" };
    const person = m.people.get(t.owner);
    if (!person || !start) return { start: "", wait: "负责人或日期无效" };
    const loads = schedule(t, cal).timeline.map((s) =>
      Math.round(s.load * 100),
    );
    if (!released.has(t.id)) {
      adjust(t, t.start, -1);
      released.add(t.id);
    }
    // A shifted calendar test can have fewer working days; use the exact
    // curve for each candidate so weekends cannot conceal a repair conflict.
    if (t.delivery?.unit === "calendar") {
      let wait = "",
        candidate = "";
      const limit = add(start, 365);
      for (let d = start; d <= limit && d <= "2099-12-31"; d = add(d, 1)) {
        if (!work(d, cal)) continue;
        const plan = schedule({ ...t, start: d }, cal);
        if (!plan.end) continue;
        const conflict = plan.slots.find(({ day, load }) => {
          const k = key(t.owner, day);
          return (
            Math.round(load * 100) >
            Math.round(capacity(person, day) * 100) -
              Math.round((m.cells.get(k)?.used ?? 0) * 100) -
              (delta.get(k) ?? 0)
          );
        });
        if (!conflict) {
          candidate = d;
          break;
        }
        wait ||= conflict.day + " · 当日剩余人力不足";
      }
      adjust(t, candidate || t.start, 1);
      return { start: candidate, wait };
    }
    const days: string[] = [],
      free: number[] = [];
    let wait = "",
      candidate = "";
    const limit = add(start, 365);
    for (let day = start; day <= "2099-12-31"; day = add(day, 1)) {
      if (!work(day, cal)) continue;
      const k = key(t.owner, day);
      days.push(day);
      free.push(
        Math.round(capacity(person, day) * 100) -
          Math.round((m.cells.get(k)?.used ?? 0) * 100) -
          (delta.get(k) ?? 0),
      );
      const index = days.length - loads.length;
      if (index < 0) continue;
      if (days[index] > limit) break;
      const conflict = loads.findIndex(
        (load, j) => load > 0 && load > free[index + j],
      );
      if (conflict < 0) {
        candidate = days[index];
        break;
      }
      if (!wait) {
        const date = days[index + conflict];
        const k = key(t.owner, date);
        const cell = m.cells.get(k);
        const other = cell?.items.find((i) => !released.has(i.item.task.id));
        const source = other
          ? other.item.project.name + " / " + other.item.task.name
          : assigned.get(k);
        wait = date + " · " + (source ? source + " 占用" : "当日剩余人力不足");
      }
    }
    adjust(t, candidate || t.start, 1);
    return { start: candidate, wait };
  };
}

type EventDates = {
  first: string;
  due: string;
  release: string;
  projectedRelease: string;
  projected: string;
  predictedFirst: string;
  firstId: string;
};
function aggregate(n: Node, dates: Map<string, EventDates>): EventDates {
  const parts = n.children.map((c) => dates.get(c.id)!);
  function bound(
    key:
      | "first"
      | "due"
      | "projected"
      | "predictedFirst"
      | "release"
      | "projectedRelease",
    max: boolean,
  ) {
    let result = "";
    for (const part of parts) {
      if (!part[key]) return "";
      if (!result || (max ? part[key] > result : part[key] < result))
        result = part[key];
    }
    return result;
  }
  const predictedFirst = bound("predictedFirst", false);
  return {
    first: bound("first", false),
    due: bound("due", true),
    release: bound("release", true),
    projectedRelease: bound("projectedRelease", true),
    projected: bound("projected", true),
    predictedFirst,
    firstId:
      parts.find((x) => x.predictedFirst === predictedFirst)?.firstId ?? "",
  };
}
function gates(
  rules: Rule[],
  dates: Map<string, EventDates>,
  cal: Calendar,
  forecast: boolean,
) {
  let start = "",
    finish = "",
    missing = "";
  let opening: Constraint | undefined,
    closing: Constraint | undefined,
    unknown: Constraint | undefined;
  for (const rule of rules) {
    const source = dates.get(rule.id)!;
    const fromStart = rule.type[0] === "S";
    const event = fromStart
      ? forecast
        ? source.predictedFirst
        : source.first
      : rule.gate === "release"
        ? forecast
          ? source.projectedRelease
          : source.release
        : forecast
          ? source.projected
          : source.due;
    const shift = rule.lag + Number(rule.type === "FS");
    const day = offset(event, shift, cal);
    const bound = { rule, event, date: day };
    if (!day) {
      missing = rule.source.name;
      unknown = bound;
      break;
    }
    if (rule.type[1] === "S") {
      if (day > start) {
        start = day;
        opening = bound;
      }
    } else if (day > finish) {
      finish = day;
      closing = bound;
    }
  }
  return { start, finish, missing, unknown, opening, closing };
}
// Release selected capacity together. Among tasks whose predecessors are
// already placed, respect user priority. Unselected work stays fixed.
export function allocationOrder(
  ids: string[],
  rows: Map<string, DependencyRisk>,
  cal: Calendar,
) {
  const pending = new Set(ids),
    order: string[] = [];
  const inputs = new Map(
    ids.map((id) => [
      id,
      rows.get(id)!.rules.flatMap((r) => r.source.leaves.map((t) => t.id)),
    ]),
  );
  while (pending.size) {
    const next = ids.find(
      (id) => pending.has(id) && !inputs.get(id)!.some((x) => pending.has(x)),
    );
    if (!next) throw Error("请检查循环依赖");
    pending.delete(next);
    order.push(next);
  }
  function limits(
    id: string,
    placed: ReadonlyMap<
      string,
      { first: string; due: string; release: string }
    >,
  ) {
    const row = rows.get(id)!;
    const dates = new Map<string, EventDates>();
    for (const edge of row.rules) {
      let first = "",
        due = "",
        release = "";
      for (const t of edge.source.leaves) {
        const event = placed.get(t.id) ?? rows.get(t.id)!;
        if (!first || event.first < first) first = event.first;
        if (event.due > due) due = event.due;
        if (event.release > release) release = event.release;
      }
      dates.set(edge.id, {
        first,
        due,
        release,
        projectedRelease: release,
        predictedFirst: first,
        projected: due,
        firstId: "",
      });
    }
    const result = gates(row.rules, dates, cal, false);
    return result.unknown ? null : result;
  }
  return { order, limits };
}
function calculate(
  graph: Graph,
  cal: Calendar,
  options?: CascadeOptions,
  find?: ReturnType<typeof capacitySearch>,
  project?: Project,
  previous?: Map<string, DependencyRisk>,
) {
  const rows = new Map<string, DependencyRisk>(),
    changes = new Map<string, string>(),
    spans = new Map<string, number>();
  function startForFinish(t: Task, finish: string, lower: boolean) {
    if (!finish) return "";
    const date =
      t.delivery?.unit === "calendar"
        ? releaseAtFinish(t, finish, cal, lower)
        : !usesCalendarDays(t) && !work(finish, cal)
          ? offset(finish, lower ? 1 : -1, cal)
          : finish;
    return spanOffset(t, date, 1 - spans.get(t.id)!, cal);
  }
  const dates = new Map<string, EventDates>();
  const delayed = options?.root
    ? new Set(graph.nodes.get(options.root)?.leaves.map((t) => t.id))
    : undefined;
  const scope =
    options && !previous
      ? graph.successors(
          options.root ||
            [...graph.nodes.values()]
              .filter((n) => n.project.id === project?.id && !n.parentId)
              .map((n) => n.id),
        )
      : null;
  const edit = options?.editable ? new Set(options.editable) : undefined;
  for (const node of graph.order) {
    const task = node.task,
      p = node.project;
    if (!task) {
      dates.set(node.id, aggregate(node, dates));
      continue;
    }
    const plan = schedule(task, cal);
    const due = forecastDue(task, plan.end);
    const release = task.delivery ? task.delivery.actual || plan.release : due;
    const first = firstDate(task, plan);
    const pause = plan.slots.length
      ? plan.timeline.indexOf(plan.slots[0])
      : (task.profile?.findIndex((x) => x !== 0) ?? 0);
    const span = Math.max(
      1,
      (task.delivery?.unit === "calendar"
        ? duration({
            ...task,
            days: developmentCents(task) / 100,
            delivery: undefined,
          })
        : duration(task)) - (pause < 0 ? task.profile!.length : pause),
    );
    spans.set(task.id, span);
    const rules = graph.rules(node.id);

    const forecast = gates(rules, dates, cal, true);
    let inScope =
      !!previous ||
      !options ||
      (scope ? scope.has(task.id) : project?.id === p.id);
    const late = (date: string, min: string) =>
      date && min > date
        ? Math.max(1, workdayDelta(date, min, cal) + Number(!work(min, cal)))
        : 0;
    const natural = usesCalendarDays(task);
    const violationsAt = (forecast: boolean): DependencyRisk["violations"] => {
      const issues: DependencyRisk["violations"] = [];
      for (const rule of rules) {
        const gate = gates([rule], dates, cal, forecast);
        if (gate.unknown || !due) {
          issues.push({ rule, days: null });
          continue;
        }
        const days = Math.max(late(first, gate.start), late(due, gate.finish));
        if (!days) continue;
        // Two different weekend gates can have the same workday distance.
        const calendarDays =
          natural || (gate.finish && mayEndOnRest(task))
            ? gate.start
              ? diff(gate.start, first)
              : diff(gate.finish, due)
            : undefined;
        issues.push({ rule, days, calendarDays });
      }
      return issues;
    };
    const violations = violationsAt(false);
    let violation: number | null = 0;
    for (const { days } of violations) {
      if (days === null) {
        violation = null;
        break;
      }
      violation = Math.max(violation, days);
    }
    if (previous) {
      // Compare against the saved plan, including projected changes upstream.
      // Unrelated, pre-existing conflicts must not enter a user's transaction.
      inScope = !!worseViolation(
        { violations: violationsAt(true) },
        previous.get(task.id),
      );
    }
    const minStart = forecast.start,
      minFinish = forecast.finish;
    const onOrAfter = (date: string) =>
      !date || natural || work(date, cal) ? date : offset(date, 1, cal);
    const earliest =
      forecast.unknown || task.mode === "unknown"
        ? null
        : [
            onOrAfter(minStart),
            startForFinish(task, minFinish, true),
          ].sort()[1];
    const delay = delayed?.has(node.id) ? options!.delay : 0;
    const dependencyDays =
      task.delivery?.unit === "calendar" && earliest && first
        ? Math.max(0, workdayDelta(first, earliest, cal) - delay)
        : Math.max(
            0,
            late(first, minStart) - delay,
            late(due, minFinish) - delay,
          );
    const amount = delay + dependencyDays;
    let start = plan.start,
      projected = due,
      projectedRelease = release,
      predictedFirst = first,
      wait = "",
      resourceDays = 0,
      blocked = "";
    if (
      !previous &&
      !inScope &&
      !task.actual &&
      (earliest === null || dependencyDays > 0)
    )
      projected = "";
    if (inScope && (amount > 0 || forecast.unknown || (!due && rules.length))) {
      if (task.mode === "unknown") blocked = "本项待估算";
      else if (!due) blocked = "本项未排期";
      else if (earliest === null)
        blocked =
          "前置未排齐、受阻或超出日期范围" +
          (forecast.missing ? " · " + forecast.missing : "");
      else if (task.actual) blocked = "已完成";
      else if (task.delivery?.actual)
        blocked = "已开发准出，请单独核对修复预留";
      else if (options && (!options.edit || (edit && !edit.has(p.id))))
        blocked = "项目只读 · " + p.name;
      else if (options && task.locked) blocked = "已锁定";
      else if (
        options &&
        (first < options.today || first <= (p.freezeUntil || ""))
      )
        blocked = "含冻结投入";
      else {
        // A natural-day wait can start or end on a rest day. Moving it
        // by a workday count would overshoot or undershoot a finish gate.
        let target = offset(plan.start, natural ? delay : amount, cal);
        if (natural && target && earliest > target) target = earliest;
        const fit = target ? find?.(task, target) : undefined;
        wait = fit?.wait ?? "";
        start = fit?.start ?? target;
        if (start && target) resourceDays = workdayDelta(target, start, cal);
        const shifted = start ? schedule({ ...task, start }, cal) : null;
        projected = shifted?.end ?? "";
        projectedRelease = shifted?.release || projected;
        predictedFirst = shifted ? firstDate(task, shifted) : "";
        if (!projected)
          blocked = fit
            ? "一年内无法避开人力冲突或超出日期范围"
            : "超出日期范围";
        else changes.set(task.id, start);
      }
      if (blocked) {
        start = plan.start;
        projected = task.actual || "";
      }
    }
    if (!projected) {
      predictedFirst = "";
      projectedRelease = task.delivery?.actual || "";
    }
    const marks = graph.milestones(node.id);
    const limit = marks.reduce((end, m) => (m.date < end ? m.date : end), p.to);
    const latest =
      task.mode === "unknown"
        ? ""
        : mayEndOnRest(task) || work(limit, cal)
          ? limit
          : offset(limit, -1, cal);
    dates.set(task.id, {
      first,
      due,
      release,
      projectedRelease,
      projected,
      predictedFirst,
      firstId: task.id,
    });
    rows.set(task.id, {
      task,
      project: p,
      rules,
      marks,
      minStart,
      minFinish,
      release,
      projectedRelease,
      due,
      first,
      predictedFirst,
      cause:
        forecast.unknown ??
        (late(first, minStart) >= late(due, minFinish)
          ? (forecast.opening ?? forecast.closing)
          : forecast.closing),
      violations,
      violation,
      earliest,
      projected,
      start,
      latest,
      next: "",
      slack: null,
      status: task.mode === "unknown" ? "待估算" : "待排期",
      inScope,
      dependencyDays,
      resourceDays,
      wait,
      blocked,
    });
  }
  // Finish bounds apply to every contributing branch. A start bound applies
  // to the first contributor, without serialising its parallel siblings.
  const deadlines = new Map<string, { latest: string; next: string }>();
  function bound(id: string, latest: string, next: string) {
    const prev = deadlines.get(id);
    if (!prev || prev.latest > latest) deadlines.set(id, { latest, next });
  }
  for (let i = graph.order.length - 1; i >= 0; i--) {
    const n = graph.order[i],
      limit = deadlines.get(n.id);
    if (!n.task) {
      if (limit)
        for (const child of n.children)
          bound(child.id, limit.latest, limit.next);
      continue;
    }
    const row = rows.get(n.id)!;
    if (limit && limit.latest < row.latest) {
      row.latest =
        limit.latest && !mayEndOnRest(n.task) && !work(limit.latest, cal)
          ? offset(limit.latest, -1, cal)
          : limit.latest;
      row.next = limit.next;
    }
    if (row.projected && row.latest) {
      row.slack = workdayDelta(row.projected, row.latest, cal);
      row.status =
        row.slack <= 0 ? "关键" : row.slack <= 2 ? "临近风险" : "有余量";
    }
    if (n.task.actual) {
      row.status = "已完成";
      continue;
    }
    if (n.task.mode === "unknown") continue;
    for (const e of row.rules) {
      const target =
        e.type[1] === "S"
          ? startForFinish(n.task, row.latest, false)
          : row.latest;
      const latest = sourceLimit(target, e.lag + Number(e.type === "FS"), cal);
      if (e.type[0] === "S") {
        const source = dates.get(e.id)!.firstId;
        if (!source) continue;
        const task = rows.get(source)!.task;
        const start =
          latest && !usesCalendarDays(task) && !work(latest, cal)
            ? offset(latest, -1, cal)
            : latest;
        const last = spanOffset(task, start, spans.get(source)! - 1, cal);
        bound(
          source,
          task.delivery?.unit === "calendar"
            ? (repairCurve(task, last, cal, MAX_WORKDAYS)?.end ?? "")
            : last,
          n.id,
        );
      } else if (e.gate === "release") {
        // A release constraint is not a final-delivery deadline. Carry it
        // through each branch's own test window and repair curve.
        for (const leaf of e.source.leaves) {
          if (!leaf.delivery) {
            bound(leaf.id, latest, n.id);
            continue;
          }
          if (leaf.delivery.actual) continue;
          const release =
            latest && !work(latest, cal) ? offset(latest, -1, cal) : latest;
          const end = repairCurve(leaf, release, cal, MAX_WORKDAYS)?.end;
          if (end) bound(leaf.id, end, n.id);
        }
      } else bound(e.id, latest, n.id);
    }
  }
  return { rows, changes, dates, graph };
}

export function groupSchedule(data: Data) {
  return calculate(dependencyGraph(data.projects), data.calendar);
}
export function groupRisks(data: Data) {
  return groupSchedule(data).rows;
}
export function worseViolation(
  row: Pick<DependencyRisk, "violations">,
  previous?: DependencyRisk,
) {
  if (!row.violations.length) return;
  const key = (r: Rule) =>
    JSON.stringify([r.target.id, r.source.id, r.type, r.gate]);
  const old = new Map(previous?.violations.map((v) => [key(v.rule), v]));
  return row.violations.find(({ rule, days, calendarDays }) => {
    const before = old.get(key(rule));
    if (days === null) return before?.days !== null;
    return (
      days > (before?.days ?? 0) ||
      (days === before?.days &&
        calendarDays !== undefined &&
        before.calendarDays !== undefined &&
        calendarDays > before.calendarDays)
    );
  });
}
export function dependencyRisks(
  p: Project,
  cal: Calendar,
  projects: Project[] = [p],
) {
  const rows = calculate(dependencyGraph(projects), cal).rows;
  return new Map([...rows].filter(([, r]) => r.project.id === p.id));
}
export function earliestStart(p: Project, id: string, cal: Calendar) {
  try {
    const row = dependencyRisks(p, cal).get(id);
    return row ? row.earliest : "";
  } catch {
    return null;
  }
}
export function draftRisk(data: Data, p: Project, task: Task, parent?: string) {
  try {
    const projects = draftProjects(data.projects, p, task, parent);
    return calculate(dependencyGraph(projects), data.calendar).rows.get(
      task.id,
    );
  } catch {
    return undefined;
  }
}
export function previewCascade(
  data: Data,
  p: Project,
  options: CascadeOptions,
  m?: Model,
) {
  if (
    !Number.isSafeInteger(options.delay) ||
    options.delay < 0 ||
    options.delay > 365
  )
    throw Error("顺延天数应为 0–365 个工作日的整数");
  const graph = dependencyGraph(
    data.projects.map((q) => (q.id === p.id ? p : q)),
  );
  const initial = calculate(graph, data.calendar, options, undefined, p);
  if (!options.avoid || !initial.changes.size) return initial;
  const search = capacitySearch(
    m ?? analyze(data),
    data.calendar,
    initial.changes,
  );
  return calculate(graph, data.calendar, options, search, p);
}

export function reviewCascade(
  before: Data,
  after: Data,
  today: string,
  avoid: boolean,
  editable?: string[],
) {
  const previous = groupRisks(before);
  const graph = dependencyGraph(after.projects);
  const opts = { today, avoid, editable, edit: true, root: "", delay: 0 };
  const run = (find?: ReturnType<typeof capacitySearch>) =>
    calculate(graph, after.calendar, opts, find, undefined, previous);
  const initial = run();
  return avoid && initial.changes.size
    ? run(capacitySearch(analyze(after), after.calendar, initial.changes))
    : initial;
}
// Manual edits can retain a scheduling conflict, but never an invalid graph.
// Compare individual commitments to avoid prompting for unrelated old risks.
export function dependencyWarnings(before: Data, after: Data) {
  const linked = (d: Data) =>
    d.projects.some((p) =>
      [...p.features, ...containers(p).flatMap((f) => f.tasks)].some(
        (n) => n.predecessors !== undefined || n.milestoneId !== undefined,
      ),
    );
  if (!linked(before) && !linked(after)) return [];
  const next = calculate(dependencyGraph(after.projects), after.calendar);
  const old = calculate(dependencyGraph(before.projects), before.calendar);
  const issues: string[] = [];
  for (const [id, row] of next.rows) {
    const original = next.graph.nodes.get(id)!;
    const parent = next.graph.nodes.get(original.parentId);
    // One-to-one conversion keeps the same commitments even when the
    // execution record gets a new ID under the original summary.
    const previous =
      old.rows.get(id) ??
      (parent?.leaves.length === 1 ? old.rows.get(parent.id) : undefined);
    const path = next.graph.nodes.get(id)!.path;
    const worse = worseViolation(row, previous);
    if (worse)
      issues.push(
        path +
          " · 前置「" +
          worse.rule.source.name +
          "」" +
          (worse.rule.gate === "release" ? "开发准出 · " : "") +
          worse.rule.type +
          (worse.days === null
            ? " · 本项或前置项尚未排齐"
            : " · 比约束允许的日期早 " +
              (worse.calendarDays !== undefined
                ? worse.calendarDays + " 个自然日"
                : worse.days + " 个工作日")),
      );
    if (!previous || previous.task.id !== id) continue;
    const ancestors = (g: Graph) =>
      g
        .lineage(id)
        .slice(1)
        .filter((n) => n.value.predecessors?.length || n.value.milestoneId);
    const from = ancestors(old.graph),
      to = ancestors(next.graph);
    const changed = (a: Node[], b: Node[]) =>
      a
        .filter((x) => !b.some((y) => x.id === y.id))
        .map((n) => "「" + n.name + "」")
        .join("、");
    const added = changed(to, from),
      lost = changed(from, to);
    if (added || lost)
      issues.push(
        path +
          " · " +
          [added && "开始继承" + added, lost && "不再继承" + lost]
            .filter(Boolean)
            .join("，") +
          "的约束",
      );
  }
  return issues;
}
