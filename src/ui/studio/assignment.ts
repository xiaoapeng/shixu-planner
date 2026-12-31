import {
  needsAssignmentCapacity,
  previewAssignee,
  studioRemaining,
} from "../../domain/studioCapacity.ts";
import { reserved } from "../../domain/delivery.ts";
import { studioRanges } from "../../domain/studioOrder.ts";
import { planningWindow } from "../../domain/autoSchedule.ts";
import { normalized } from "../../domain/staffing.ts";
import {
  add,
  containers,
  md,
  schedule,
  validDate,
  workingDays,
  workdayCounter,
  type Calendar,
  type Data,
  type Model,
  type Person,
  type Project,
  type Task,
} from "../../domain/plan.ts";
import {
  placementOutsideMonth,
  placementSignature,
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
  refit?: { finish: string; loads: string };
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

// A priority change can keep the draft alive after a round trip. Use the
// same per-task comparison as rebase, without pruning the undo/receipt log.
export function suggestionMonth(
  navigation: AssignmentWindow,
  latest: Placement | undefined,
  draft: Pick<Draft, "actions" | "stepOffset">,
  original: Project,
  ctx: Studio,
) {
  if (!latest || latest.navigation !== navigation) return navigation.month;
  const moves: Placement[] = [];
  const checked = new Map<string, boolean>();
  let tasks: Map<string, Task> | undefined;
  function moved(id: string) {
    if (!checked.has(id)) {
      tasks ??= new Map(
        containers(original).flatMap((g) =>
          g.tasks.map((t) => [t.id, t] as const),
        ),
      );
      const before = tasks.get(id);
      const after = ctx.task(id);
      checked.set(
        id,
        before?.start !== after.start ||
          placementSignature(before, false) !==
            placementSignature(after, false),
      );
    }
    return checked.get(id);
  }
  for (let p: Placement | undefined = latest; p; p = p.previous) {
    if (!p.step) {
      // Acknowledged moves are already folded into this base month.
      moves.push(p);
      break;
    }
    const cmd = draft.actions[p.step - (draft.stepOffset ?? 0) - 1];
    if (cmd?.kind === "move" && cmd.ids.some(moved)) moves.push(p);
  }
  let month = navigation.month;
  for (const move of moves.reverse()) {
    if (!move.step) month = move.month;
    const span = move === latest ? ctx.model.items.get(move.id) : move.span;
    if (ctx.ranks.has(move.id)) month = placementMonth(month, span);
  }
  return month;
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
  actions: readonly Command[],
  latest?: Placement,
): (Draft & AssignmentHints)[] {
  const byStep = new Map(
    previous.map((s) => [(s.stepOffset ?? 0) + s.actions.length + 1, s]),
  );
  // Compaction can bring steps older than the original undo window back
  // into view. Assignment and batch changes need their original local
  // inputs. Stop at the last missing one, never jump across it on undo.
  const boundary = rebuilt.findLastIndex((snapshot) => {
    const index = snapshot.actions.length;
    if (byStep.has(steps[index])) return false;
    const kind = actions[index].kind;
    return (
      kind !== "move" &&
      kind !== "effort" &&
      kind !== "priority" &&
      kind !== "link" &&
      kind !== "unlink"
    );
  });
  return rebuilt.slice(boundary + 1).map((snapshot) => {
    const restored: Draft & AssignmentHints = {
      ...snapshot,
      placement: placementAt(latest, snapshot.actions.length),
    };
    const old = byStep.get(steps[snapshot.actions.length]);
    if (!old) return restored;
    // A reconstructed move may still need to inherit the month on undo.
    // Only an explicit empty origin predates the first assignment.
    if ("startMonths" in old)
      restored.startMonths = assignmentWindows(
        old.startMonths,
        snapshot.project,
      );
    if (!old.starts?.size) return restored;
    // Index only batches with an input, including all their members in
    // case the leader changes. Standalone inputs must stay ungrouped.
    const standalone = new Set(old.starts.keys());
    const before = new Map<string, string[]>();
    for (const group of old.project.studio?.batches ?? []) {
      if (group.length < 2) continue;
      if (standalone.delete(group[0]))
        for (const id of group) before.set(id, group);
      for (let i = 1; i < group.length; i++) standalone.delete(group[i]);
      if (!standalone.size) break;
    }
    const groups = snapshot.project.studio?.batches ?? [];
    const starts = carryBatchStarts(old.starts, before, groups);
    for (const group of groups) {
      if (!standalone.size) break;
      if (group.length < 2) continue;
      for (const id of group) standalone.delete(id);
    }
    if (!starts.size && !standalone.size) return restored;
    for (const row of containers(snapshot.project)) {
      for (const t of row.tasks) {
        if (t.start || !t.owner || t.mode) starts.delete(t.id);
        else if (standalone.has(t.id)) starts.set(t.id, old.starts.get(t.id)!);
      }
    }
    if (starts.size) restored.starts = starts;
    return restored;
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
  const first = ctx.batches.get(id)?.[0] ?? id;
  for (const prior of ctx.layout.order) {
    if (prior === first) break;
    if (ctx.fixed.has(prior)) continue;
    const batch = ctx.batches.get(prior);
    if (!batch || batch.length === 1) {
      if (windows.get(prior) === origin)
        month = placementMonth(month, ctx.model.items.get(prior));
    } else if (batch[0] === prior) {
      // A merge can combine separate selections, even in the same month.
      const peers = batch.filter((member) => windows.get(member) === origin);
      if (peers.length) month = placementMonth(month, ctx.batchSummary(peers));
    }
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
    // A placement consumes the proposed start. A fixed booking uses its
    // own date range, so undo must recover the unused input, even "".
    if (!ctx.fixed.has(id) && ctx.model.items.get(id)?.task.start)
      starts.delete(id);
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

  // Legacy plans can wrap a standalone task in a one-item batch. The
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
        !ctx.fixed.has(t.id) &&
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

function hasForecastDates(start: string, starts: ReadonlyMap<string, string>) {
  if (!validDate(start)) return false;
  for (const value of starts.values())
    if (value !== start && !validDate(value)) return false;
  return true;
}

// For dated work, compare each candidate on the original first effort day.
// A proposed start only describes pending work.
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
  if (!hasForecastDates(anchor, starts)) return { date: "" };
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

// Share the calendar index within one preview. The original due date
// is excluded from the delay, while the new due date is included.
export function reassignmentDelayCounter(calendar: Calendar) {
  let count: ReturnType<typeof workdayCounter> | undefined;
  return (before: string, after: string) => {
    if (!before || after <= before) return 0;
    count ??= workdayCounter(calendar);
    return count(add(before, 1), after);
  };
}

// Compare complete delivery dates, even for a two-stage item. A mixed
// selection also gets a separate forecast for its undated batches.
export function revisedDates(
  ctx: Studio,
  data: Data,
  ids: string[],
  owner: string,
  simulatedEnds?: Map<string, string>,
) {
  const dated = ids.filter((id) =>
    needsAssignmentCapacity(ctx.task(id), owner),
  );
  const delayDays = reassignmentDelayCounter(data.calendar);
  let first = "",
    end = "",
    late = 0,
    loads = "";
  for (const { id, plan } of batchPlans(data, ctx.project.id, dated)) {
    simulatedEnds?.set(id, plan.end);
    const before = ctx.model.items.get(id)!.end;
    if (!first || plan.start < first) first = plan.start;
    if (plan.end > end) end = plan.end;
    late = Math.max(late, delayDays(before, plan.end));
    if (
      dated.length === 1 &&
      plan.slots.length <= 4 &&
      !ctx.task(id).delivery
    ) {
      loads = plan.slots.map((s) => s.load).join(" + ") + " 人日";
    }
  }
  const date = end.slice(0, 4) === ctx.project.from.slice(0, 4) ? md(end) : end;
  const delay = late
    ? " · " + (dated.length > 1 ? "单项最多延后 " : "晚 ") + late + " 工作日"
    : "";
  const start =
    first.slice(0, 4) === ctx.project.from.slice(0, 4) ? md(first) : first;
  const finish = date + " 完成" + delay;
  return {
    finish,
    loads,
    end,
    range: (first !== end ? start + " 至 " : "") + finish,
  };
}

// Only for a fully dated selection. Check each new owner's qualifications
// and daily ledger before sharing the unchanged dependency/deadline verdict.
// Role warnings and individual retiming proposals stay in the full preview.
export function preservingCandidate(
  selection: Selection,
  estimates: Map<string, Preview>,
) {
  const { ctx, ids } = selection;
  const owners = new Map<string, Map<string, number>>();
  const constrainedOwners = new Set<string>();
  const needed = new Map<string, number>();
  const required = new Map<string, number>();
  let preserves: boolean | undefined;
  for (const id of ids) {
    const { task, slots, release } = ctx.model.items.get(id)!;
    const risk = ctx.risks.get(id)!;
    if (risk.rules.length || risk.deadlines.length)
      constrainedOwners.add(task.owner);
    let held = owners.get(task.owner);
    if (!held) {
      held = new Map<string, number>();
      owners.set(task.owner, held);
    }
    for (const { name, level } of task.skills ?? []) {
      const skill = normalized(name);
      required.set(skill, Math.max(required.get(skill) ?? 0, level));
    }
    for (const { day, load } of slots) {
      if (!load || !reserved(task, release, day)) continue;
      const cents = Math.round(load * 100);
      needed.set(day, (needed.get(day) ?? 0) + cents);
      if (task.owner) held.set(day, (held.get(day) ?? 0) + cents);
    }
  }
  const model = ctx.candidateModel();
  return (person: Person) => {
    const { id } = person;
    const held = owners.get(id);
    if (held && owners.size === 1) return false;
    if (required.size) {
      const skills = new Map(
        person.skills?.map((s) => [normalized(s.name), s.level]),
      );
      for (const [name, level] of required)
        if ((skills.get(name) ?? 0) < level) return false;
    }
    // Free capacity already excludes the candidate's own tasks. Existing
    // overloads on days with no incoming work do not prevent a transfer.
    for (const [day, cents] of needed) {
      const incoming = cents - (held?.get(day) ?? 0);
      if (!incoming) continue;
      const free = studioRemaining(model, id, day, ctx.data.calendar);
      if (Math.round(free * 100) < incoming) return false;
    }
    // The scheduler only validates incoming dependencies and deadlines.
    // Only owners retaining constrained tasks skip any of those checks.
    const shared = !constrainedOwners.has(id);
    if (shared && preserves !== undefined) return preserves;
    const row = estimates.get(id) ?? preview(selection, id).next().value;
    estimates.set(id, row);
    const keep = !row.blocked && !row.refit;
    if (shared) preserves = keep;
    return keep;
  };
}

export function* preview(
  { ctx, ids, start, firstDay, startFor, requested }: Selection,
  owner: string,
): Generator<Preview, Preview> {
  let assigned = false;
  let refit: Preview["refit"];
  try {
    const input = assignmentRequests(ctx, ids, requested);
    if (input.conflict)
      return { label: "起点不同", reason: input.conflict, blocked: true };
    const pid = ctx.project.id;
    const result = previewAssignee(ctx.data, pid, ids, owner, ctx.day);
    const data = result.data;
    const pending = ids.filter((id) => !ctx.task(id).start);
    const simulatedEnds = new Map<string, string>();
    if (result.refit)
      refit = revisedDates(
        ctx,
        data,
        ids,
        owner,
        pending.length ? simulatedEnds : undefined,
      );
    assigned = true;
    if (!pending.length)
      return refit ? { label: "按余量改派", refit } : { label: "保留原排期" };
    if (!hasForecastDates(start, input.starts))
      return { label: "可先分人", refit };

    // A revised booking can change the suggestion for any pending batch,
    // including the first. A typed date always takes precedence.
    const layout = data.projects.find((p) => p.id === pid)!.studio!;
    // Standalone tasks are still placed in order, even though they never
    // become persistent batches. Dated and unselected tasks break a range.
    const batches = studioRanges(layout.order, pending);
    const starts = new Map<string, string>();
    let forecast: ReturnType<typeof result.forecast> | undefined;
    let end = "",
      visibleFrom = firstDay;
    for (const [i, batch] of batches.entries()) {
      yield {
        refit,
        label:
          batches.length === 1 ? "试排中…" : `试排 ${i + 1}/${batches.length}`,
      };
      // Confirming a batch changes the suggested start of later batches.
      // Carry only the newly simulated dates, without rebuilding the UI model.
      const useStart =
        startFor !== undefined ? batch.includes(startFor) : !refit && i === 0;
      const anchor =
        input.starts.get(batch[0]) ??
        (useStart ? start : suggestDay(ctx, batch, visibleFrom, simulatedEnds));
      starts.set(batch[0], anchor);
      forecast ??= result.forecast(batches);
      // The simulated batch can span the original month even when its
      // first task ends earlier. Match the board's whole-batch range.
      const span = { start: "", end: "" };
      for (const plan of forecast(anchor)) {
        if (plan.start && (!span.start || plan.start < span.start))
          span.start = plan.start;
        if (plan.end > span.end) span.end = plan.end;
        simulatedEnds.set(plan.id, plan.end);
      }
      if (placementOutsideMonth(visibleFrom.slice(0, 7), span))
        visibleFrom = span.start.slice(0, 7) + "-01";
      if (span.end > end) end = span.end;
    }
    const date = end.slice(0, 4) === start.slice(0, 4) ? md(end) : end;
    const scope = pending.length === ids.length ? "" : "待排项";
    return { starts, refit, label: scope + "预计 " + date + " 完成" };
  } catch (error) {
    return {
      refit,
      label: assigned ? "可先分人" : "无法分配",
      reason: error instanceof Error ? error.message : "请核对排期",
      blocked: !assigned,
    };
  }
}
