import { studioRanges } from "../../domain/studioOrder.ts";
import { planningWindow } from "../../domain/autoSchedule.ts";
import {
  containers,
  md,
  schedule,
  workingDays,
  type Calendar,
  type Data,
  type Model,
  type Project,
} from "../../domain/plan.ts";
import {
  placementOutsideMonth,
  run,
  suggestDay,
  type Draft,
  type Command,
  type MoveObserver,
  type Studio,
} from "./draft.ts";

export type Selection = {
  ctx: Studio;
  ids: string[];
  start: string;
  firstDay: string;
  startFor?: string;
  requested?: ReadonlyMap<string, string>;
};
export type Preview = {
  starts?: ReadonlyMap<string, string>;
  label: string;
  reason?: string;
  blocked?: boolean;
};

// Tasks assigned together share one immutable origin. Membership is the map
// itself, so later reassignment cannot leave stale IDs in earlier selections.
type AssignmentWindow = Readonly<{ month: string }>;
type PlacementSpan = Readonly<{ start: string; end: string }>;
type Placement = Readonly<{
  navigation: AssignmentWindow;
  month: string;
  id: string;
  step: number;
  previous?: Placement;
  span?: PlacementSpan;
  intermediate?: boolean;
}>;
export type AssignmentHints = {
  starts?: ReadonlyMap<string, string>;
  startMonths?: ReadonlyMap<string, AssignmentWindow>;
  // A move may change the default for unanchored batches. This follows
  // draft history, but an explicit change of month supersedes older moves.
  placement?: Placement;
};

export function placementMonth(month: string, plan?: PlacementSpan) {
  return plan && placementOutsideMonth(month, plan)
    ? plan.start.slice(0, 7)
    : month;
}

// Capture only the dates visible before the next move. The full schedule
// includes daily loads and must not be retained in this session history.
export function priorPlacement(previous?: Placement, plan?: PlacementSpan) {
  // Only the final move has a counterpart in the latest plan. Temporarily
  // clearing a task must not erase its earlier, already confirmed dates.
  if (!previous || previous.intermediate) return previous;
  const span = plan && { start: plan.start, end: plan.end };
  return { ...previous, span };
}

export function placementAt(latest: Placement | undefined, step: number) {
  let placement = latest;
  while (placement && placement.step > step) placement = placement.previous;
  return placement;
}

// Each move inherits the month shown just before it. Follow the operated
// row, which may be anywhere in a batch, even beyond the undo limit.
export function placementReplay(
  latest: Placement | undefined,
  calendar: Calendar,
  base?: {
    project: Project;
    items?: Model["items"];
    confirmed?: readonly Command[];
    offset?: number;
  },
) {
  const moves = new Map<number, Placement>();
  const { confirmed = [], offset = 0 } = base ?? {};
  const saved: Placement[] = [];
  const movedAgain = new Set<string>();
  for (let p = latest; p; p = p.previous) {
    const command = confirmed[p.step - offset - 1];
    if (p.step === 0 || command?.kind === "move") {
      saved.push(movedAgain.has(p.id) ? { ...p, intermediate: true } : p);
      if (command?.kind === "move")
        for (const id of command.ids) movedAgain.add(id);
    } else if (p.step > offset) {
      moves.set(p.step, p);
    }
  }
  // Confirmed moves now form a single non-undoable base. The latest plan
  // can change any row in the sequence. Only a superseded intermediate
  // position has no counterpart in that plan.
  let current: Placement | undefined;
  if (base && saved.length) {
    // The live page already computed the latest full plan. Reuse it only
    // for acknowledged rows, never for intermediate draft states.
    const { items, project } = base;
    const tasks = items
      ? undefined
      : new Map(
          containers(project).flatMap((group) =>
            group.tasks.map((t) => [t.id, t] as const),
          ),
        );
    function savedPlan(id: string) {
      const item = items?.get(id);
      if (item?.project.id === project.id) return item;
      const task = tasks?.get(id);
      return task?.start ? schedule(task, calendar) : undefined;
    }
    let month = saved[saved.length - 1].navigation.month;
    for (const move of saved.reverse()) {
      const latestPlan = savedPlan(move.id);
      const plan =
        move.intermediate && latestPlan?.start ? move.span : latestPlan;
      current = priorPlacement(
        { ...move, month, step: 0, previous: current },
        plan,
      );
      month = placementMonth(month, plan);
    }
  }
  const observe: MoveObserver = (original, step, before) => {
    const move = moves.get(original);
    if (!move) return;
    const previous = current;
    const task = previous && before.get(previous.id)?.task;
    const plan = task && schedule(task, calendar);
    const month = placementMonth(
      previous?.month ?? move.navigation.month,
      plan,
    );
    current = {
      navigation: move.navigation,
      month,
      id: move.id,
      step,
      previous: priorPlacement(previous, plan),
    };
  };
  return {
    observe,
    get current() {
      return current;
    },
  };
}

// Replaying an unassignment removes the last live reference to its month.
// Match the snapshot just before each retained step, not the latest owner.
export function assignmentHistory(
  previous: readonly (Draft & AssignmentHints)[],
  rebuilt: Draft[],
  steps: readonly number[],
  latest?: Placement,
): (Draft & AssignmentHints)[] {
  const byStep = new Map(
    previous.map((s) => [(s.stepOffset ?? 0) + s.actions.length + 1, s]),
  );
  return rebuilt.map((snapshot) => {
    const placement = placementAt(latest, snapshot.actions.length);
    const old = byStep.get(steps[snapshot.actions.length]);
    if (!old) return { ...snapshot, placement };
    const startMonths = assignmentWindows(old.startMonths, snapshot.project);
    if (!old.starts?.size) return { ...snapshot, startMonths, placement };
    const before = new Map<string, string[]>();
    for (const group of old.project.studio?.batches ?? [])
      for (const id of group) before.set(id, group);
    const groups = snapshot.project.studio?.batches ?? [];
    const starts = carryBatchStarts(old.starts, before, groups);
    const grouped = new Set(groups.flat());
    for (const row of containers(snapshot.project)) {
      for (const t of row.tasks) {
        if (t.start || !t.owner || t.mode) starts.delete(t.id);
        else if (
          !before.has(t.id) &&
          !grouped.has(t.id) &&
          old.starts.has(t.id)
        )
          starts.set(t.id, old.starts.get(t.id)!);
      }
    }
    return {
      ...snapshot,
      startMonths,
      placement,
      starts: starts.size ? starts : undefined,
    };
  });
}

// The month belongs to each assigned task, unlike a manually entered start
// shared by an exact batch. Placing or splitting it does not end assignment.
export function assignmentWindows(
  previous: ReadonlyMap<string, AssignmentWindow> | undefined,
  project: Project,
  assigned?: {
    month: string;
    members: ReadonlySet<string>;
    sameBatch?: boolean;
  },
) {
  const windows = new Map<string, AssignmentWindow>();
  if (!previous?.size && !assigned) return windows;
  const current = assigned && { month: assigned.month };
  for (const group of containers(project)) {
    for (const task of group.tasks) {
      if (!task.owner || task.mode) continue;
      const old = previous?.get(task.id);
      const origin =
        !task.start &&
        assigned?.members.has(task.id) &&
        !(assigned.sameBatch && old)
          ? current
          : old;
      if (origin) windows.set(task.id, origin);
    }
  }
  return windows;
}

// Follow the same automatic month changes as the candidate forecast, using
// the current placements. The viewport may still show a superseded result.
export function assignmentMonth(
  ctx: Studio,
  id: string,
  windows: AssignmentHints["startMonths"],
) {
  if (!windows) return;
  const origin = windows.get(id);
  if (!origin) return;
  let month = origin.month;
  for (const prior of ctx.layout.order) {
    if (prior === id) break;
    if (windows.get(prior) !== origin || ctx.fixed.has(prior)) continue;
    const batch = ctx.batches.get(prior);
    if (batch && batch[0] !== prior) continue;
    const plan = ctx.model.items.get(prior);
    month = placementMonth(month, plan);
  }
  return month;
}

// A placement consumes only that batch's hint. Unrelated commands can
// reorder whole batches, but a split or merge must not transfer the hint
// to a different set of tasks, even if the leading ID is still the same.
export function carryBatchStarts(
  starts: ReadonlyMap<string, string> | undefined,
  previous: Studio["batches"],
  next: string[][],
  placed?: string,
) {
  const kept = new Map<string, string>();
  if (!starts?.size) return kept;
  for (const batch of next) {
    const old = previous.get(batch[0]);
    if (!old || old[0] === placed || old.length !== batch.length) continue;
    const start = starts.get(old[0]);
    if (start !== undefined && batch.every((id) => previous.get(id) === old))
      kept.set(batch[0], start);
  }
  return kept;
}

// Every edit (including undo/redo) can replace the layout. Dates typed
// since the last snapshot win for matching batches and standalone items.
export function restoreBatchStarts(
  ctx: Studio,
  current: ReadonlyMap<string, string> | undefined,
  target: Project,
  previous?: ReadonlyMap<string, string>,
) {
  if (!current?.size && !previous?.size) return;
  const starts = new Map(previous);
  for (const id of starts.keys()) {
    // Do not resurrect the date consumed by a placement being undone.
    if (ctx.model.items.get(id)?.task.start) starts.delete(id);
  }
  const groups = target.studio?.batches ?? [];
  // For an unchanged group, absence is meaningful too. A hint may have
  // been consumed or explicitly removed since this snapshot was taken.
  if (previous?.size) {
    for (const group of groups) {
      const old = ctx.batches.get(group[0]);
      if (
        old?.length === group.length &&
        group.every((id) => ctx.batches.get(id) === old)
      )
        starts.delete(group[0]);
    }
  }
  for (const [id, value] of carryBatchStarts(current, ctx.batches, groups))
    starts.set(id, value);

  // Reassignment can wrap a standalone task in a one-item batch. The
  // requested date belongs to that same task in both representations.
  const multi = new Set(groups.filter((group) => group.length > 1).flat());
  for (const group of containers(target)) {
    for (const t of group.tasks) {
      if (t.start || !t.owner || t.mode) {
        starts.delete(t.id);
        continue;
      }
      const value = current?.get(t.id);
      if (
        !multi.has(t.id) &&
        (ctx.batches.get(t.id)?.length ?? 1) === 1 &&
        ctx.model.items.get(t.id)?.task.owner
      ) {
        if (value === undefined) starts.delete(t.id);
        else starts.set(t.id, value);
      }
    }
  }
  return starts.size ? starts : undefined;
}

// Resolve dates by the batch the assignment will create, never by which
// row was focused last. Two different inputs cannot silently become one.
export function assignmentRequests(
  ctx: Studio,
  ids: string[],
  requested?: ReadonlyMap<string, string>,
) {
  const starts = new Map<string, string>();
  if (requested?.size) {
    const pending = ids.filter((id) => !ctx.task(id).start);
    for (const group of studioRanges(ctx.layout.order, pending)) {
      let first: string | undefined;
      for (const id of group) {
        const value = requested.get(id);
        if (value === undefined) continue;
        if (first !== undefined && starts.get(group[0]) !== value) {
          const describe = (key: string) =>
            "「" +
            ctx.label(key, true) +
            "」" +
            (requested.get(key) || "未填日期");
          return {
            starts,
            conflict:
              describe(first) +
              "与" +
              describe(id) +
              "的起点不同。同一批次共用一个起点，请先统一日期或分别排期。",
          };
        }
        first ??= id;
        starts.set(group[0], value);
      }
    }
  }
  return { starts, conflict: "" };
}

// Already scheduled tasks keep their dates on reassignment. A proposed
// start only describes pending work, never the capacity of a dated group.
export function assignmentBalance(
  { ctx, ids, start, startFor }: Selection,
  starts: ReadonlyMap<string, string>,
): { date: string; notice?: string } {
  if (ctx.freezeNotice) return { date: "", notice: ctx.freezeNotice };
  const pending = ids.find((id) => !ctx.task(id).start);
  if (!pending) {
    let earliest = "";
    for (const id of ids) {
      const day = ctx.model.items.get(id)?.slots[0]?.day;
      if (day && (!earliest || day < earliest)) earliest = day;
    }
    return { date: earliest };
  }
  const anchor = startFor ? start : (starts.get(pending) ?? start);
  if (!anchor || [...starts.values()].includes("")) return { date: "" };
  const { base, thaw } = planningWindow(ctx.project, {
    today: ctx.day,
    from: anchor,
  });
  const date = workingDays(base, ctx.data.calendar, 1).next().value;
  if (!date)
    return {
      date: "",
      notice: "所选起点之后没有可排期的工作日，请调整批次起点或工作日历。",
    };
  if (date === anchor) return { date };
  const reason =
    base === anchor
      ? "起点为休息日"
      : base === thaw
        ? `项目冻结至 ${ctx.project.freezeUntil}`
        : base === ctx.project.from
          ? `项目于 ${base} 开始`
          : "起点早于今天";
  return { date, notice: reason + "。" };
}

// Only inspect the simulated batch. Building a whole board just to find
// its first date or its delivery would also recompute every unrelated risk.
function* batchPlans(data: Data, pid: string, ids: string[]) {
  const project = data.projects.find((p) => p.id === pid)!;
  const remaining = new Set(ids);
  for (const group of containers(project)) {
    for (const task of group.tasks) {
      if (!remaining.delete(task.id)) continue;
      yield { id: task.id, plan: schedule(task, data.calendar) };
      if (!remaining.size) return;
    }
  }
}

export function previewBatchStart(ctx: Studio, ids: string[], start: string) {
  const pid = ctx.project.id;
  const data = run(ctx.data, pid, ctx.day, { kind: "move", ids, start });
  let first = "";
  for (const { plan } of batchPlans(data, pid, ids))
    if (plan.start && (!first || plan.start < first)) first = plan.start;
  return first;
}

export function* preview(
  { ctx, ids, start, firstDay, startFor, requested }: Selection,
  owner: string,
): Generator<Preview, Preview> {
  let assigned = false;
  try {
    const input = assignmentRequests(ctx, ids, requested);
    if (input.conflict)
      return { label: "起点不同", reason: input.conflict, blocked: true };
    const pid = ctx.project.id;
    let data = run(ctx.data, pid, ctx.day, { kind: "assign", ids, owner });
    assigned = true;
    const pending = new Set(ids.filter((id) => !ctx.task(id).start));
    if (!pending.size) return { label: "保留原排期" };
    if (!start || [...input.starts.values()].includes(""))
      return { label: "可先分人" };

    // Dated items keep their bookings. Only simulate dragging each new
    // undated batch, in priority order, without saving those dates.
    const layout = data.projects.find((p) => p.id === pid)!.studio!;
    const batches = layout.batches.filter((batch) => pending.has(batch[0]));
    const starts = new Map<string, string>();
    const simulatedEnds = new Map<string, string>();
    let end = "",
      visibleFrom = firstDay;
    for (const [i, batch] of batches.entries()) {
      yield {
        label:
          batches.length === 1 ? "试排中…" : `试排 ${i + 1}/${batches.length}`,
      };
      // Confirming a batch changes the suggested start of later batches.
      // Carry only the newly simulated dates, without rebuilding the UI model.
      const useStart =
        startFor !== undefined ? batch.includes(startFor) : i === 0;
      const anchor =
        input.starts.get(batch[0]) ??
        (useStart ? start : suggestDay(ctx, batch, visibleFrom, simulatedEnds));
      starts.set(batch[0], anchor);
      data = run(data, pid, ctx.day, {
        kind: "move",
        ids: batch,
        start: anchor,
      });
      for (const { id, plan } of batchPlans(data, pid, batch)) {
        // Selecting the first row of each new batch follows the board's
        // month navigation. The scheduler skips non-working days itself.
        if (
          id === batch[0] &&
          placementOutsideMonth(visibleFrom.slice(0, 7), plan)
        )
          visibleFrom = plan.start.slice(0, 7) + "-01";
        simulatedEnds.set(id, plan.end);
        if (plan.end > end) end = plan.end;
      }
    }
    const date = end.slice(0, 4) === start.slice(0, 4) ? md(end) : end;
    const scope = pending.size === ids.length ? "" : "待排项";
    return { starts, label: scope + "预计 " + date + " 完成" };
  } catch (error) {
    return {
      label: assigned ? "可先分人" : "无法分配",
      reason: error instanceof Error ? error.message : "请核对排期",
      blocked: !assigned,
    };
  }
}
