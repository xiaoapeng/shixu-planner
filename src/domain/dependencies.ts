import { phaseChangeProblem } from "./phaseBand.ts";
import { shiftWorkingDays as offset } from "./calendar.ts";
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
  phaseLimitLabel,
  schedule,
  validDate,
  usesCalendarDays,
  work,
  workdayCounter,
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
  dependencyNames,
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
  // To reach a lower bound either clock suffices. To stay under a ceiling
  // both must fit. Both inverses therefore use the earlier release date.
  return deadline < repair ? deadline : repair;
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
  deadlines: ReturnType<Graph["deadlines"]>;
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
  violations: {
    rule: Rule;
    days: number | null;
    calendarDays?: number;
    requiredDate?: string;
  }[];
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
  return (t: Task, start: string, deadline?: string) => {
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
      adjust(
        t,
        candidate &&
          (!deadline ||
            schedule({ ...t, start: candidate }, cal).end <= deadline)
          ? candidate
          : t.start,
        1,
      );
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
    adjust(
      t,
      candidate &&
        (!deadline || schedule({ ...t, start: candidate }, cal).end <= deadline)
        ? candidate
        : t.start,
      1,
    );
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
type ShiftDate = (date: string, days: number) => string;

// A dependency sweep can ask for the same workday offset for many edges.
// Keep each direction local to one calculation, even if the calendar is
// edited in place before the next calculation.
function cachedShift(cal: Calendar, compute: typeof offset): ShiftDate {
  const results = new Map<string, string>();
  return (date, days) => {
    if (!date || days === 0) return date;
    const key = date + "/" + days;
    let result = results.get(key);
    if (result === undefined) {
      result = compute(date, days, cal);
      results.set(key, result);
    }
    return result;
  };
}

function gates(
  rules: Rule[],
  dates: Map<string, EventDates>,
  shiftDate: ShiftDate,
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
    const day = shiftDate(event, shift);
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
function phaseDates({ from, to }: { from: string; to: string }): EventDates {
  return {
    first: from,
    predictedFirst: from,
    due: to,
    projected: to,
    release: "",
    projectedRelease: "",
    firstId: "",
  };
}

// Pause after a batch so the caller can choose the next anchor using its
// delivery dates. Parents and successors see every earlier placement.
export function dependencyDateWalker(graph: Graph, cal: Calendar) {
  const shiftDate: ShiftDate = (date, days) => offset(date, days, cal);
  const dates = new Map<string, EventDates>();
  for (const source of graph.sources.values())
    if (source.phase) dates.set(source.id, phaseDates(source.phase));
  let cursor = 0;
  return (
    through: string | undefined,
    place: (
      task: Task,
      limits: ReturnType<typeof gates>,
    ) => ReturnType<typeof schedule> | undefined,
  ) => {
    while (cursor < graph.order.length) {
      const node = graph.order[cursor++];
      const task = node.task;
      if (!task) {
        dates.set(node.id, aggregate(node, dates));
        continue;
      }
      const plan =
        place(task, gates(graph.rules(node.id), dates, shiftDate, false)) ??
        schedule(task, cal);
      const due = forecastDue(task, plan.end);
      const release = task.delivery
        ? task.delivery.actual || plan.release
        : due;
      const first = firstDate(task, plan);
      dates.set(task.id, {
        first,
        due,
        release,
        projectedRelease: release,
        projected: due,
        predictedFirst: first,
        firstId: task.id,
      });
      if (node.id === through) return;
    }
  };
}
// Release selected capacity together. Among tasks whose predecessors are
// already placed, respect user priority. Unselected work stays fixed.
export function allocationOrder(
  ids: string[],
  rows: Map<string, DependencyRisk>,
  cal: Calendar,
) {
  const shiftDate: ShiftDate = (date, days) => offset(date, days, cal);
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
      if (edge.source.phase) {
        dates.set(edge.id, phaseDates(edge.source.phase));
        continue;
      }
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
    const result = gates(row.rules, dates, shiftDate, false);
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
  plans?: Model["items"],
) {
  const rows = new Map<string, DependencyRisk>(),
    changes = new Map<string, string>(),
    spans = new Map<string, number>();
  const shiftDate = cachedShift(cal, offset);
  const latestSource = cachedShift(cal, sourceLimit);
  let count: ReturnType<typeof workdayCounter> | undefined;
  function delta(from: string, to: string) {
    if (from === to) return 0;
    // workdayCounter includes both ends. workdayDelta excludes the earlier day.
    count ??= workdayCounter(cal);
    const days = from < to ? count(add(from, 1), to) : count(add(to, 1), from);
    return days && from > to ? -days : days;
  }
  function startForFinish(t: Task, finish: string, lower: boolean) {
    if (!finish) return "";
    const date =
      t.delivery?.unit === "calendar"
        ? releaseAtFinish(t, finish, cal, lower)
        : !usesCalendarDays(t) && !work(finish, cal)
          ? shiftDate(finish, lower ? 1 : -1)
          : finish;
    return spanOffset(t, date, 1 - spans.get(t.id)!, cal);
  }
  const dates = new Map<string, EventDates>();
  for (const source of graph.sources.values())
    if (source.phase) dates.set(source.id, phaseDates(source.phase));
  const delayed = options?.root
    ? new Set(graph.nodes.get(options.root)?.leaves.map((t) => t.id))
    : undefined;
  const scope =
    options && !previous
      ? graph.successors(
          options.root ||
            [...graph.sources.values()]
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
    const existing = plans?.get(task.id);
    const plan = existing?.task === task ? existing : schedule(task, cal);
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

    const cutoffs = graph.deadlines(task.id, cal);
    const cutoff = cutoffs[0];
    const forecast = gates(rules, dates, shiftDate, true);
    let inScope =
      !!previous ||
      !options ||
      (scope ? scope.has(task.id) : project?.id === p.id);
    const late = (date: string, min: string) =>
      date && min > date
        ? Math.max(1, delta(date, min) + Number(!work(min, cal)))
        : 0;
    const natural = usesCalendarDays(task);
    const violationsAt = (forecast: boolean): DependencyRisk["violations"] => {
      const issues: DependencyRisk["violations"] = [];
      for (const rule of rules) {
        const gate = gates([rule], dates, shiftDate, forecast);
        if (gate.unknown || !due) {
          issues.push({
            rule,
            days: null,
            ...(!gate.unknown && { requiredDate: gate.start || gate.finish }),
          });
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
        issues.push({
          rule,
          days,
          calendarDays,
          requiredDate: gate.start || gate.finish,
        });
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
      inScope = !!manualViolation(
        { task, due, violations: violationsAt(true) },
        previous.get(task.id),
      );
    }
    const minStart = forecast.start,
      minFinish = forecast.finish;
    const onOrAfter = (date: string) =>
      !date || natural || work(date, cal) ? date : shiftDate(date, 1);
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
        ? Math.max(0, delta(first, earliest) - delay)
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
          "前置排期不完整、受阻或超出日期范围" +
          (forecast.missing ? " · " + forecast.missing : "");
      else if (task.actual) blocked = "已完成";
      else if (task.delivery?.actual)
        blocked = "已开发准出，请单独核对修复预留";
      else if (options && (!options.edit || (edit && !edit.has(p.id))))
        blocked = "项目只读 · " + p.name;
      else if (options && task.locked) blocked = "已锁定";
      else if (options && p.studio?.fixed.some((f) => f.id === task.id))
        blocked = "固定投入，请在沉浸排期中单独调整";
      else if (
        options &&
        (first < options.today || first <= (p.freezeUntil || ""))
      )
        blocked = "含冻结投入";
      else {
        // A natural-day wait can start or end on a rest day. Moving it
        // by a workday count would overshoot or undershoot a finish gate.
        let target = shiftDate(plan.start, natural ? delay : amount);
        if (natural && target && earliest > target) target = earliest;
        const fit = target ? find?.(task, target, cutoff?.date) : undefined;
        wait = fit?.wait ?? "";
        start = fit?.start ?? target;
        if (start && target) resourceDays = delta(target, start);
        const shifted = start ? schedule({ ...task, start }, cal) : null;
        projected = shifted?.end ?? "";
        projectedRelease = shifted?.release || projected;
        predictedFirst = shifted ? firstDate(task, shifted) : "";
        if (!projected)
          blocked = fit
            ? "一年内无法避开人力冲突或超出日期范围"
            : "超出日期范围";
        else if (options && cutoff && projected > cutoff.date)
          blocked =
            (resourceDays > 0
              ? "避开人力冲突需再顺延 " + resourceDays + " 个工作日。"
              : "") +
            phaseOverrun(cutoff, projected, cal) +
            "。无法自动顺延。";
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
    const limit = marks.reduce(
      (end, m) => (m.date < end ? m.date : end),
      cutoff && cutoff.date < p.to ? cutoff.date : p.to,
    );
    const latest =
      task.mode === "unknown"
        ? ""
        : mayEndOnRest(task) || work(limit, cal)
          ? limit
          : shiftDate(limit, -1);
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
      deadlines: cutoffs,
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
  const releaseLimits = new Map<string, { latest: string; next: string }>();
  function boundRelease(id: string, latest: string, next: string) {
    const prev = releaseLimits.get(id);
    if (!prev || prev.latest > latest) releaseLimits.set(id, { latest, next });
  }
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
          ? shiftDate(limit.latest, -1)
          : limit.latest;
      row.next = limit.next;
    }
    let latestFirst: string | undefined;
    if (n.task.delivery?.unit === "calendar" && !n.task.actual && row.latest) {
      // Several release dates can lead to the same finish over a weekend.
      // Keep explicit release/start limits and propagate only dates that
      // the forward schedule can actually reach.
      let release = releaseAtFinish(n.task, row.latest, cal, false);
      const cap = releaseLimits.get(n.id);
      if (cap && cap.latest < release) {
        release = cap.latest;
        row.next = cap.next;
      }
      row.latest =
        release && (repairCurve(n.task, release, cal, MAX_WORKDAYS)?.end ?? "");
      latestFirst = spanOffset(n.task, release, 1 - spans.get(n.id)!, cal);
    }
    if (row.projected && row.latest) {
      row.slack = delta(row.projected, row.latest);
      row.status =
        row.slack <= 0 ? "关键" : row.slack <= 2 ? "临近风险" : "有余量";
    }
    if (n.task.actual) {
      row.status = "已完成";
      continue;
    }
    if (n.task.mode === "unknown") continue;
    for (const e of row.rules) {
      if (e.source.phase) continue;
      const target =
        e.type[1] === "S"
          ? (latestFirst ??= startForFinish(n.task, row.latest, false))
          : row.latest;
      const latest = latestSource(target, e.lag + Number(e.type === "FS"));
      if (e.type[0] === "S") {
        const source = dates.get(e.id)!.firstId;
        if (!source) continue;
        const task = rows.get(source)!.task;
        const start =
          latest && !usesCalendarDays(task) && !work(latest, cal)
            ? shiftDate(latest, -1)
            : latest;
        const last = spanOffset(task, start, spans.get(source)! - 1, cal);
        if (task.delivery?.unit === "calendar")
          boundRelease(source, last, n.id);
        else bound(source, last, n.id);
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
            latest && !work(latest, cal) ? shiftDate(latest, -1) : latest;
          if (leaf.delivery.unit === "calendar") {
            boundRelease(leaf.id, release, n.id);
            continue;
          }
          const end = repairCurve(leaf, release, cal, MAX_WORKDAYS)?.end;
          if (end) bound(leaf.id, end, n.id);
        }
      } else bound(e.id, latest, n.id);
    }
  }
  return { rows, changes, dates, graph };
}

export function groupSchedule(data: Data, model?: Model) {
  const plans =
    model?.projects === data.projects && model.calendar === data.calendar
      ? model.items
      : undefined;
  return calculate(
    dependencyGraph(data.projects),
    data.calendar,
    undefined,
    undefined,
    undefined,
    undefined,
    plans,
  );
}
export function groupRisks(data: Data) {
  return groupSchedule(data).rows;
}
// A fixed phase provides dates to plan against. With no dates on the item
// yet, there is nothing to move. Losing an existing date still needs review.
function manualViolation(
  row: Pick<DependencyRisk, "violations" | "task" | "due">,
  previous?: DependencyRisk,
) {
  if (row.task.start || row.due || previous?.due || previous?.task.start)
    return worseViolation(row, previous);
  const violations = row.violations.filter(
    ({ rule }) => !rule.source.phase || rule.target.id !== row.task.id,
  );
  return worseViolation({ violations }, previous);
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
function phaseOverrun(
  cutoff: DependencyRisk["deadlines"][number],
  due: string,
  cal: Calendar,
) {
  const behind = workdayDelta(cutoff.date, due, cal);
  const amount =
    behind > 0 ? behind + " 个工作日" : diff(due, cutoff.date) + " 个自然日";
  return phaseLimitLabel(cutoff) + "，交付日 " + due + "，超期 " + amount;
}

// Manual edits can retain a scheduling conflict, but never an invalid graph.
// Compare individual commitments to avoid prompting for unrelated old risks.
export function dependencyChanges(before: Data, after: Data) {
  const issues: string[] = [];
  const overruns: string[] = [];
  const linked = (d: Data) =>
    d.projects.some((p) =>
      [...p.features, ...containers(p).flatMap((f) => f.tasks)].some(
        (n) =>
          n.predecessors !== undefined ||
          n.milestoneId !== undefined ||
          n.phaseDeadline !== undefined,
      ),
    );
  if (!linked(before) && !linked(after)) return { issues, overruns };
  const graph = dependencyGraph(after.projects);
  const prior = dependencyGraph(before.projects);
  const issue = phaseChangeProblem(before, after, graph, prior);
  if (issue) throw Error(issue);
  const next = calculate(graph, after.calendar);
  const old = calculate(prior, before.calendar);
  const name = dependencyNames(graph, prior);
  for (const [id, row] of next.rows) {
    const original = next.graph.nodes.get(id)!;
    const parent = next.graph.nodes.get(original.parentId);
    // One-to-one conversion keeps the same commitments even when the
    // execution record gets a new ID under the original summary.
    const previous =
      old.rows.get(id) ??
      (parent?.leaves.length === 1 ? old.rows.get(parent.id) : undefined);
    // A stage change can affect a different project even when its tasks
    // are untouched. Compare each commitment; do not repeat an old warning.
    const overdue = row.deadlines.find((d) => {
      if (!row.due || row.due <= d.date) return false;
      const prior = previous?.deadlines.find(
        (x) => x.id === d.id && x.target.id === d.target.id,
      );
      if (!prior || !previous?.due || previous.due <= prior.date) return true;
      return (
        row.due > previous.due ||
        d.date < prior.date ||
        workdayDelta(d.date, row.due, after.calendar) >
          workdayDelta(prior.date, previous.due, before.calendar)
      );
    });
    if (overdue)
      overruns.push(
        name(original, true) +
          " · " +
          phaseOverrun(overdue, row.due, after.calendar),
      );
    const worse = manualViolation(row, previous);
    if (worse)
      issues.push(
        name(original, true) +
          " · 前置「" +
          name(
            worse.rule.source,
            !!worse.rule.source.phase ||
              worse.rule.source.project.id !== row.project.id,
          ) +
          "」" +
          (worse.rule.gate === "release" ? "开发准出 · " : "") +
          worse.rule.type +
          (worse.days === null
            ? " · 本项或前置项排期不完整"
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
        .filter(
          (n) =>
            n.value.predecessors?.length ||
            n.value.milestoneId ||
            n.value.phaseDeadline,
        );
    const from = ancestors(old.graph),
      to = ancestors(next.graph);
    const changed = (a: Node[], b: Node[]) =>
      a
        .filter((x) => !b.some((y) => x.id === y.id))
        .map((n) => "「" + name(n) + "」")
        .join("、");
    const added = changed(to, from),
      lost = changed(from, to);
    if (added || lost)
      issues.push(
        name(original, true) +
          " · " +
          [added && "开始继承" + added, lost && "不再继承" + lost]
            .filter(Boolean)
            .join("，") +
          "的约束",
      );
  }
  return { issues, overruns };
}

export function dependencyWarnings(before: Data, after: Data) {
  const { issues, overruns } = dependencyChanges(before, after);
  return [...overruns, ...issues];
}
