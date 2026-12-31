import {
  type Data,
  type Predecessor,
  type StudioLayout,
  type Project,
  type Task,
  analyze,
  fmt,
  add,
  validDate,
  work,
  workingDays,
  schedule,
  range,
  diff,
} from "../../domain/plan.ts";
import { reserved } from "../../domain/delivery.ts";
import { planningWindow } from "../../domain/autoSchedule.ts";
import { studioSignature } from "../../domain/studioReconcile.ts";
import { indexTree } from "../../domain/tree.ts";
import { labelKey } from "../../domain/names.ts";
import { matchesRole } from "../../domain/staffing.ts";
import {
  dependencyGraph,
  dependencySignature,
  type Rule,
} from "../../domain/relations.ts";
import {
  dependencyLabels,
  dependencyTaskLabel,
  quoteLabel,
} from "../taskLabels.ts";
import {
  groupSchedule,
  type DependencyRisk,
} from "../../domain/dependencies.ts";
import { phaseRanges } from "../../domain/overhead.ts";
import {
  assignStudio,
  changeStudioEffort,
  withStudioEffort,
  moveStudio,
  fixStudio,
  releaseStudio,
  studioBlocked,
  studioScope,
} from "../../domain/studioCapacity.ts";
import {
  linkStudioTasks,
  unlinkStudioTasks,
  moveStudioPriority,
  priorityShift,
  studioOrderIntent,
  studioLabels,
  normalizeStudio,
  splitStudioBatch,
  mergeStudioBatches,
} from "../../domain/studioOrder.ts";

import {
  type AssignmentCommand,
  type Bookings,
  assignmentResult,
  bookings,
  incomingTasks,
  pendingReassignments,
  reviewAssignment,
  sameGroups,
  selectedBatches,
} from "./assignmentResult.ts";

// A typed shift is only a proposal for the currently scheduled group.
// Never transfer the input to a different group when a reply arrives.
export function samePlacement(ctx: Studio, ids: string[], next: Project) {
  const group = next.studio?.batches.find((g) => g.includes(ids[0]));
  if (
    (group &&
      (group.length !== ids.length || group.some((id, i) => id !== ids[i]))) ||
    (!group && ids.length !== 1) ||
    next.studio?.fixed.some((entry) => entry.id === ids[0])
  )
    return false;
  const { byId } = indexTree(next);
  return ids.every((id) => {
    const prior = ctx.task(id);
    const task = byId.get(id)?.task;
    return (
      !!task?.start && task.start === prior.start && task.owner === prior.owner
    );
  });
}

// Record the booking at form open, before any undo during version review.
// For a fixed period the total is derived from the calendar.
export function fixedTarget(task: Task, layout?: StudioLayout) {
  const period = layout?.fixed.find((f) => f.id === task.id);
  return JSON.stringify([
    task.id,
    task.lineage,
    task.owner,
    period ? [period.from, period.to, period.rate] : placementSignature(task),
    layout?.batches.find(
      (group) => group.length > 1 && group.includes(task.id),
    ),
  ]);
}

export function canResumeFixed(
  { id, owner, target }: { id: string; owner: string; target: string },
  next: Project,
  { data, day }: Base,
) {
  const task = indexTree(next).byId.get(id)?.task;
  return (
    !!task &&
    !task.delivery &&
    fixedTarget(task, next.studio) === target &&
    (!owner || data.people.some((person) => person.id === owner)) &&
    !studioBlocked(task, next, data.calendar, day) &&
    !frozenToLimit(next, data)
  );
}

export function canResumeEffort(
  { id, target }: { id: string; target: string },
  next: Project,
  { data, day }: Base,
) {
  const task = indexTree(next).byId.get(id)?.task;
  return (
    !!task &&
    !next.studio?.fixed.some((f) => f.id === id) &&
    fixedTarget(task, next.studio) === target &&
    !studioBlocked(task, next, data.calendar, day)
  );
}

export type Command =
  | {
      kind: "effort";
      id: string;
      days: number;
      intent?: ReturnType<typeof estimateOf>;
    }
  | AssignmentCommand
  | {
      kind: "move";
      ids: string[];
      start: string;
      refit?: boolean;
      intent?: { scheduled: boolean; owner: string; starts: string[] };
    }
  | {
      kind: "fix";
      intent?: Bookings;
      id: string;
      owner: string;
      from: string;
      to: string;
      rate: number;
    }
  | { kind: "release"; ids: string[]; intent?: Bookings }
  | {
      kind: "priority" | "merge";
      id: string;
      target: string;
      intent?: ReturnType<typeof studioOrderIntent>;
    }
  | {
      kind: "unlink";
      intent?: Predecessor;
      id: string;
      target: string;
    }
  | { kind: "link"; id: string; target: string }
  | {
      kind: "split";
      id: string;
      mode: "all" | "one" | "detach";
      intent?: ReturnType<typeof studioOrderIntent>;
    };

// The person and delivery settings identify the estimate. A preceding
// placement may legitimately recalculate its dates and daily loads.
function effortTask(tree: ReturnType<typeof indexTree>, id: string) {
  const t = tree.byId.get(id)?.task;
  if (!t) throw Error("原执行项已不存在，请重新选择");
  return t;
}

function estimateTarget(t: Task, owner = t.owner) {
  return JSON.stringify(
    [t.lineage, owner, t.rate, t.delivery, t.mode],
    comparable,
  );
}

function estimateOf(t: Task, days: number) {
  // A shorter estimate may trim the tail. The identical committed result
  // can be skipped, but a different curve at the same total needs review.
  const profile = JSON.stringify(t.profile ?? null);
  const result = t.profile
    ? JSON.stringify(withStudioEffort(t, days).profile ?? null)
    : profile;
  return {
    days: t.days,
    target: estimateTarget(t),
    start: t.start,
    profile,
    ...(result !== profile && { result }),
  };
}

export function recordResult(
  cmd: Command,
  project: Project,
  tree?: ReturnType<typeof indexTree>,
): Command {
  return cmd.kind === "assign"
    ? {
        ...cmd,
        result: assignmentResult(
          tree ?? indexTree(project),
          project.studio!,
          cmd.ids,
        ),
      }
    : cmd;
}

function cutSource(command: Command) {
  if (command.kind === "fix") return command.intent?.batches[0];
  if (command.kind === "split" && command.mode !== "all")
    return command.intent?.source;
}

// Check the outcome as well as the input. In ABC, removing B separates
// A and C. Repeating the same command after a reorder to ACB would join them.
function checkRegroup(
  command: Command,
  layout: StudioLayout,
  assignedGroups?: string[][],
) {
  let expected: string[][];
  if (command.kind === "assign") {
    if (!assignedGroups || command.ids.length < 2) return;
    expected = assignedGroups;
  } else if (command.kind === "fix" || command.kind === "split") {
    const source = cutSource(command);
    if (!source || source.length < 3) return;
    const cut = source.indexOf(command.id);
    expected = [source.slice(0, cut), source.slice(cut + 1)].filter(
      (group) => group.length,
    );
  } else return;
  const current = selectedBatches(
    layout,
    new Set(command.kind === "assign" ? command.ids : expected.flat()),
  );
  if (!sameGroups(expected, current))
    throw Error(
      command.kind === "assign"
        ? "优先级变化后，原选区会合批或拆批。请核对批次成员后重新划选。"
        : "批次内的顺序已变化，移出此项会改变剩余批次的成员。请核对后重新选择。",
    );
}

// Preserve what the user selected, even if a later version reuses the same IDs.
export function captureIntent(
  command: Command,
  layout: StudioLayout,
  project: Project,
): Command {
  switch (command.kind) {
    case "effort":
      return {
        ...command,
        intent: estimateOf(
          effortTask(indexTree(project), command.id),
          command.days,
        ),
      };
    case "release":
    case "assign":
    case "fix":
      return {
        ...command,
        intent: bookings(
          indexTree(project),
          layout,
          command.kind === "fix" ? [command.id] : command.ids,
        ),
      };
    case "move": {
      const { byId } = indexTree(project);
      const members = command.ids.map((id) => {
        const task = byId.get(id)?.task;
        if (!task) throw Error("原批次已不存在，请核对最新计划");
        return task;
      });
      const task = members[0];
      return {
        ...command,
        intent: {
          scheduled: !!task.start,
          owner: task.owner,
          starts: members.map((t) => t.start),
        },
      };
    }
    case "priority":
    case "merge":
    case "split":
      return {
        ...command,
        intent: studioOrderIntent(
          layout,
          command.id,
          command.kind === "split" ? undefined : command.target,
        ),
      };
    case "unlink": {
      const intent = indexTree(project)
        .byId.get(command.target)
        ?.task?.predecessors?.find((p) => p.id === command.id);
      if (!intent) throw Error("原前置依赖不存在，请核对最新关系");
      return { ...command, intent };
    }
    default:
      return command;
  }
}

export type Base = { data: Data; pid: string; day: string; revision: number };
export const STUDIO_UNDO_LIMIT = 30;
export type Draft = {
  project: Project;
  actions: Command[];
  // Net-zero prefixes are removed from the commands but remain undoable
  // in this session. Reopening preserves numbering until a successful rebase.
  stepOffset?: number;
  linkReview?: {
    step: number;
    id: string;
    name: string;
    from: number;
    to: number;
  }[];
};
// Refitting can delete and reinsert profile after other optional fields.
// Ignore object key order, never the order of days, tasks or batches.
function comparable(key: string, value: unknown) {
  if (key === "predecessors")
    return dependencySignature(value as Predecessor[] | undefined);
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const fields = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(fields)
      .sort()
      .map((name) => [name, fields[name]]),
  );
}
export function projectSignature(project: Project, layout = project.studio) {
  return JSON.stringify(
    [{ ...project, studio: undefined }, studioSignature(layout)],
    comparable,
  );
}
export function replace(data: Data, project: Project): Data {
  return {
    ...data,
    projects: data.projects.map((p) => (p.id === project.id ? project : p)),
  };
}
export function run(
  data: Data,
  pid: string,
  day: string,
  action: Command,
): Data {
  if (action.kind === "move" || action.kind === "assign") {
    const scope = studioScope(
      data,
      pid,
      action.kind === "assign" ? action.owner : undefined,
    );
    const result = execute(scope, pid, day, action);
    if (result === scope) return data;
    return scope === data
      ? result
      : replace(
          data,
          result.projects.find((p) => p.id === pid)!,
        );
  }
  return execute(data, pid, day, action);
}

function execute(
  data: Data,
  pid: string,
  day: string,
  action: Command,
  layout?: StudioLayout,
  dependents?: (ids: string[]) => Set<string>,
): Data {
  switch (action.kind) {
    case "effort":
      return changeStudioEffort(data, pid, action.id, action.days, day, layout);
    case "assign":
      return assignStudio(
        data,
        pid,
        action.ids,
        action.owner,
        day,
        action.refit,
        layout,
      );
    case "move":
      return moveStudio(
        data,
        pid,
        action.ids,
        action.start,
        day,
        action.refit,
        action.intent,
      );
    case "fix":
      return fixStudio(
        data,
        pid,
        action.id,
        action.owner,
        action.from,
        action.to,
        action.rate,
        day,
      );
    case "release":
      return releaseStudio(data, pid, action.ids, day);
    case "priority":
      return moveStudioPriority(
        data,
        pid,
        action.id,
        action.target,
        action.intent,
        layout,
        dependents,
      );
    case "link":
      return linkStudioTasks(data, pid, action.id, action.target);
    case "unlink":
      return unlinkStudioTasks(
        data,
        pid,
        action.id,
        action.target,
        action.intent,
      );
    case "split":
      return splitStudioBatch(data, pid, action.id, action.mode, action.intent);
    case "merge":
      return mergeStudioBatches(
        data,
        pid,
        action.id,
        action.target,
        action.intent,
      );
    default:
      throw Error("草稿操作不受支持");
  }
}
// Review metadata belongs to this rebase only, never to stored commands.
type PlacementCheck = { id: string; step: number } & (
  | { kind: "restored" }
  | { kind: "cleared"; load: string }
  | { kind: "releasedFixed"; days: number }
);
type ReplayCommand = Command & {
  draftStep?: number;
  effortOrigin?: Project[];
  originalLoads?: [string, string][];
  placementChecks?: PlacementCheck[];
  rankCheck?: { before: string[]; intended: string[]; origin: Base };
};
function reassignedDates(command: AssignmentCommand) {
  if (!command.refit || !command.intent) return [];
  return incomingTasks(command);
}

function changesRank(c: Command) {
  return c.kind === "priority" || c.kind === "link";
}
function loadSignature(task: Task | undefined) {
  return JSON.stringify([task?.days, task?.rate, task?.profile]);
}

// Only first placement, refitting and assigning dated work consult other
// tasks' bookings. A manual shift preserves offsets within its own group.
function scheduledTransfer(cmd: Command) {
  if (cmd.kind === "move" && (!cmd.intent?.scheduled || cmd.refit))
    return { owner: cmd.intent?.owner, ids: cmd.ids };
  if (cmd.kind === "assign") {
    const ids = incomingTasks(cmd);
    if (ids.length) return { owner: cmd.owner, ids };
  }
}

type EstimateGraph = ReturnType<typeof dependencyGraph>;

// A scheduling step between two estimates must not silently move a successor
// or take a different share of the assignee's day. Check both versions and
// apply draft link changes up to each placement, never changes made later.
function usesEstimate(
  graph: EstimateGraph,
  actions: ReplayCommand[],
  id: string,
  owner: string | undefined,
  index: number,
  match: number,
) {
  const links = new Map<string, Map<string, boolean>>();
  let affected: Set<string> | undefined;
  for (let i = 0; i < match; i++) {
    const cmd = actions[i];
    if (cmd.kind === "link" || cmd.kind === "unlink") {
      const targets = links.get(cmd.id) ?? new Map<string, boolean>();
      targets.set(cmd.target, cmd.kind === "link");
      links.set(cmd.id, targets);
      affected = undefined;
    }
    if (i <= index) continue;
    const transfer = scheduledTransfer(cmd);
    if (!transfer) continue;
    if (transfer.owner === owner) return true;
    affected ??= graph.successors(id, links);
    for (const key of transfer.ids) if (affected.has(key)) return true;
  }
  return false;
}

// Undated transfers have no reservation. Track the owner at each estimate,
// stopping at the first operation that can change dates or daily loads.
function pendingAssignment(
  actions: ReplayCommand[],
  index: number,
  task: Task,
  old: ReturnType<typeof estimateOf>,
) {
  if (old.start || task.start) return;
  let target = old.target;
  const changes = new Map<number, string>();
  for (let i = index + 1; i < actions.length; i++) {
    const action = actions[i];
    if (action.kind === "fix" && action.id === task.id) break;
    if (!("ids" in action)) continue;
    const pos = action.ids.indexOf(task.id);
    if (pos < 0) continue;
    if (action.kind !== "assign" || !action.result) break;
    const before = action.intent?.items[pos];
    if (
      !before ||
      before.start ||
      before.fixed ||
      estimateTarget(task, before.owner) !== target
    )
      break;
    if (before.owner === action.owner) continue;
    target = estimateTarget(task, action.owner);
    changes.set(i, target);
  }
  const actual = estimateTarget(task);
  if (changes.size && (actual === old.target || actual === target))
    return { before: old.target, changes };
}

// Keep the matching step itself so locks, freezes and the exact curve are
// checked normally. Intervening operations are still replayed in order.
function matchingEffort(
  actions: ReplayCommand[],
  index: number,
  id: string,
  current: ReturnType<typeof estimateOf>,
  graphs: () => { latest: EstimateGraph; original: EstimateGraph } | undefined,
  assignment?: ReturnType<typeof pendingAssignment>,
) {
  let match = index;
  let target = assignment?.before ?? current.target;
  for (let i = index + 1; i < actions.length; i++) {
    const next = actions[i];
    if (next.kind !== "effort") {
      // Including an existing owner's task in a selection can regroup it,
      // but its own reservation stays put. Incoming work is checked below.
      if (next.kind === "assign") {
        const at = next.ids.indexOf(id);
        if (at >= 0 && next.intent?.items[at]?.owner !== next.owner) {
          const after = assignment?.changes.get(i);
          if (!after) break;
          target = after;
        }
      } else if (
        (next.kind === "fix" && next.id === id) ||
        ("ids" in next && next.ids.includes(id))
      )
        break;
      continue;
    }
    if (next.id !== id) continue;
    const saved = next.intent;
    if (!saved || saved.target !== target || saved.start !== current.start)
      break;
    if (
      next.days === current.days &&
      (saved.result ?? saved.profile) === current.profile
    )
      match = i;
  }
  // Undated work has neither a reservation nor a delivery date. Only build
  // dependency graphs for a real match spanning a capacity-based operation.
  if (
    current.start &&
    match > index + 1 &&
    actions.slice(index + 1, match).some(scheduledTransfer)
  ) {
    const pair = graphs();
    if (!pair) return index;
    // Earlier local edits may have reassigned this task before either
    // estimate. Its owner now is the one that occupied the intermediate days.
    const { latest, original } = pair;
    const owner = latest.nodes.get(id)?.task?.owner;
    if (
      usesEstimate(latest, actions, id, owner, index, match) ||
      usesEstimate(original, actions, id, owner, index, match)
    )
      return index;
  }
  return match;
}

export function replay(
  base: Base,
  actions: ReplayCommand[],
  restoringSameVersion = false,
  past?: Draft[],
): Draft {
  return replayWithSteps(base, actions, restoringSameVersion, past).draft;
}

// Original step numbers let the editor pair rebuilt undo snapshots with
// their session-only input, even after skipped or cancelled operations.
export type MoveObserver = (
  originalStep: number,
  retainedStep: number,
  before: ReturnType<typeof indexTree>["byId"],
) => void;

export function replayWithSteps(
  base: Base,
  actions: ReplayCommand[],
  restoringSameVersion: boolean,
  past?: Draft[],
  onMove?: MoveObserver,
) {
  const { draft, steps } = replaySteps(
    base,
    actions,
    restoringSameVersion ? "restore" : "rebase",
    { past, onMove },
  );
  const checks = actions[0]?.placementChecks;
  if (checks?.length) {
    const latest = indexTree(
      base.data.projects.find((p) => p.id === base.pid)!,
    );
    const result = indexTree(draft.project);
    for (const check of checks) {
      const { id, step } = check;
      const task = result.byId.get(id)?.task;
      let reason: string;
      switch (check.kind) {
        case "releasedFixed":
          if (task?.days === check.days) continue;
          reason = "已退回待分配，但原固定区间的工作日变化会改变工作量";
          break;
        case "cleared":
          if (loadSignature(task) === check.load) continue;
          reason = "已清除日期，但重算会改变待排项的逐日投入";
          break;
        case "restored":
          if (
            placementSignature(latest.byId.get(id)?.task) ===
            placementSignature(task)
          )
            continue;
          reason =
            "已恢复原排期，但按最新工作日历和人力余量重算会改变日期或每日投入";
          break;
      }
      throw Error(
        `第 ${step} 步未完成。「${studioLabels(latest)(id, true)}」${reason}，请核对后重新安排`,
      );
    }
  }
  const check = actions[0]?.rankCheck;
  if (check) {
    const latest = base.data.projects.find((p) => p.id === base.pid)!;
    const remote = normalizeStudio(base.data, latest).order;
    const pair = rankConflict(check.before, check.intended, remote, draft);
    if (pair) {
      const label = studioLabels(indexTree(latest));
      const reversed = (order: string[]) =>
        order.indexOf(pair[0]) > order.indexOf(pair[1]);
      // A missing local swap originates in the original draft. An extra
      // swap happened during replay, which may have skipped entire steps.
      const lost =
        reversed(remote) === reversed(draft.project.studio?.order ?? remote);
      const step = lost
        ? rankStep(check.origin, actions, check.before, reversed)
        : rankStep(
            base,
            draft.actions.map((cmd, i) => ({ ...cmd, draftStep: steps[i] })),
            remote,
            reversed,
          );
      throw Error(
        (step === undefined ? "重算未完成。" : "第 " + step + " 步未完成。") +
          "「" +
          label(pair[0], true) +
          "」与「" +
          label(pair[1], true) +
          "」的优先级调整相互冲突，请核对最新顺序",
      );
    }
  }
  return { draft, steps };
}

// A whole batch or a dependent row can move without either endpoint of
// the gesture being in the conflicting pair. Only trace a multi-step
// conflict, so normal rebase does not retain a copy of every intermediate order.
function rankStep(
  base: Base,
  actions: ReplayCommand[],
  before: string[],
  reversed: (order: string[]) => boolean,
) {
  const ranks = actions.filter(changesRank);
  if (ranks.length === 1) return ranks[0].draftStep;
  let previous = reversed(before);
  let changed: number | undefined;
  function onRank(step: number, order: string[]) {
    const current = reversed(order);
    if (current !== previous) changed = step;
    previous = current;
  }
  // Each drag records both validated groups. Only move their rows, without
  // recalculating intervening assignments and dates.
  let order = before;
  for (const cmd of ranks) {
    if (cmd.kind !== "priority" || !cmd.intent) {
      // A link can move any dependent row. Restore the whole sequence
      // with the shared graph, without merging or recording undo again.
      previous = reversed(before);
      changed = undefined;
      replaySteps(base, actions, "restore", { onRank });
      return changed;
    }
    const shift = priorityShift(order, cmd.id, cmd.target, cmd.intent);
    if (!shift) continue;
    order = shift.order;
    onRank(cmd.draftStep!, order);
  }
  return changed;
}

// A retained drag can use an anchor that moved on another device. Only the
// relative order of surviving rows matters. A pair that changed on either
// side must stay reversed; an unchanged pair must not move incidentally.
function rankConflict(
  before: string[],
  intended: string[],
  remote: string[],
  draft: Draft,
) {
  const rank = (ids: string[]) => new Map(ids.map((id, i) => [id, i]));
  const latest = rank(remote);
  const ids = before.filter((id) => latest.has(id));
  const current = ids.map((id) => latest.get(id)!);
  if (current.every((n, i) => !i || current[i - 1] < n)) return;
  const mine = rank(intended),
    merged = rank(draft.project.studio?.order ?? remote);
  const desired = ids.map((id) => mine.get(id)!);
  const result = ids.map((id) => merged.get(id)!);
  const reviews = new Map<
    string,
    Map<number, NonNullable<Draft["linkReview"]>[number]>
  >();
  for (const change of draft.linkReview ?? []) {
    if (!reviews.has(change.id)) reviews.set(change.id, new Map());
    reviews.get(change.id)!.set(change.step, change);
  }
  // Two rows can move together in the confirmation panel. Only accept a
  // reversal when the same link explicitly shows both sides crossing.
  function reviewed(a: string, b: string, reversed: boolean) {
    const left = reviews.get(a),
      right = reviews.get(b);
    if (!left || !right) return false;
    for (const [step, x] of left) {
      const y = right.get(step);
      if (!y) continue;
      const wasReversed = x.from > y.from;
      const nowReversed = x.to > y.to;
      if (wasReversed !== nowReversed && nowReversed === reversed) return true;
    }
    return false;
  }
  // Skip rows that still precede every following row in all three orders.
  // Two small independent drags should not scan every pair in a long list.
  let firstRemote = Infinity,
    firstLocal = Infinity,
    firstMerged = Infinity;
  for (let i = ids.length - 1; i >= 0; i--) {
    firstRemote = Math.min(firstRemote, current[i]);
    firstLocal = Math.min(firstLocal, desired[i]);
    firstMerged = Math.min(firstMerged, result[i]);
    if (
      current[i] === firstRemote &&
      desired[i] === firstLocal &&
      result[i] === firstMerged
    )
      continue;
    for (let j = i + 1; j < ids.length; j++) {
      const remoteReversed = current[i] > current[j];
      const changed = remoteReversed || desired[i] > desired[j];
      const reversed = result[i] > result[j];
      if (changed === reversed) continue;
      // Explicit link-driven reordering has its own confirmation panel.
      if (remoteReversed !== reversed && reviewed(ids[i], ids[j], reversed))
        continue;
      return [ids[i], ids[j]];
    }
  }
}
function replaySteps(
  base: Base,
  actions: ReplayCommand[],
  mode: "restore" | "verify" | "rebase",
  {
    past,
    onMove,
    onRank,
  }: {
    past?: Draft[];
    onMove?: MoveObserver;
    onRank?: (step: number, order: string[]) => void;
  } = {},
) {
  let data = base.data;
  const pending: Command[] = [];
  const steps: number[] = [];
  const linkReview: NonNullable<Draft["linkReview"]> = [];
  // A previous placement can move when other work consumes its old slot.
  // Only that locally derived date may differ, not the chosen owner or lock.
  const derivedDates = new Set<string>();
  const derivedProfiles = new Set<string>();
  const matchedEdges = new Set<string>();
  const matchedOwners = new Set<string>();
  const completedAssignments = new Set<number>();
  const effortThrough = new Map<string, number>();
  const matchedLoads = new Map<string, number>();
  // Several estimates can refer to the same intermediate placement. Share
  // graphs only within a replay and only for the same immutable plan.
  let originalGraph: EstimateGraph | undefined;
  let latestGraph: { projects: Project[]; graph: EstimateGraph } | undefined;
  function estimateGraphs() {
    const source = actions[0].effortOrigin;
    if (!source) return;
    originalGraph ??= dependencyGraph(source);
    if (latestGraph?.projects !== data.projects)
      latestGraph = {
        projects: data.projects,
        graph: dependencyGraph(data.projects),
      };
    return { original: originalGraph, latest: latestGraph.graph };
  }
  let initialTree: ReturnType<typeof indexTree> | undefined;
  // Only links change reachability during replay. Keep the graph local
  // and use it solely for paths, never for task values or current rank.
  let successors: EstimateGraph["successors"] | undefined;
  function dependents(ids: string[]) {
    successors ??= dependencyGraph(data.projects).successors;
    return successors(ids);
  }
  // Already completed commands leave the plan untouched. Reuse the same
  // normalized layout and task index until a step actually changes it.
  let currentLayout: StudioLayout | undefined;
  let currentTree: ReturnType<typeof indexTree> | undefined;
  let linkLabel: ReturnType<typeof studioLabels> | undefined;
  let step = 0;
  try {
    for (const [i, action] of actions.entries()) {
      if (completedAssignments.has(i)) continue;
      const {
        draftStep,
        effortOrigin: _effortOrigin,
        originalLoads,
        rankCheck: _rankCheck,
        placementChecks: _placementChecks,
        ...command
      } = action;
      void _effortOrigin;
      void _rankCheck;
      void _placementChecks;
      step = draftStep ?? i + 1;
      function checkLoads() {
        if (!originalLoads) return;
        const project = base.data.projects.find((p) => p.id === base.pid);
        if (!project) throw Error("当前项目已移除");
        initialTree ??= indexTree(project);
        for (const [id, original] of originalLoads) {
          // A preceding estimate already verified the new total, daily
          // rate and exact curve. Other members still need their own check.
          if (matchedLoads.has(id)) continue;
          const task = initialTree.byId.get(id)?.task;
          if (loadSignature(task) !== original)
            throw Error(
              "「" +
                studioLabels(initialTree)(id, true) +
                "」的工作量或逐日投入已变化，请核对后重新安排",
            );
        }
      }
      // An identical completed reassignment can have a different profile
      // than the initial version. Recognize that result before checking it.
      if (command.kind !== "assign") checkLoads();
      let cmd: Command = command;
      if (
        cmd.kind !== "link" &&
        (!cmd.intent ||
          Array.isArray(cmd.intent) ||
          (cmd.kind === "move" && !cmd.intent.starts))
      ) {
        // Legacy actions can only be resolved against their original version.
        const project = data.projects.find((p) => p.id === base.pid);
        if (mode === "rebase" || !project)
          throw Error("旧草稿缺少操作范围，请核对最新计划");
        currentLayout ??= normalizeStudio(data, project);
        cmd = captureIntent(cmd, currentLayout, project);
      }
      let beforeMove: ReturnType<typeof indexTree> | undefined;
      let assignedGroups: string[][] | undefined;
      if (cmd.kind === "priority" && !currentLayout) {
        const project = data.projects.find((p) => p.id === base.pid);
        if (!project) throw Error("当前项目已移除");
        currentLayout = normalizeStudio(data, project);
      }
      if (cmd.kind === "effort") {
        if (i < (effortThrough.get(cmd.id) ?? 0)) continue;
        const project = data.projects.find((p) => p.id === base.pid);
        if (!project) throw Error("当前项目已移除");
        currentTree ??= indexTree(project);
        const task = effortTask(currentTree, cmd.id);
        const current = estimateOf(task, cmd.days);
        const old = cmd.intent;
        const changedLoad =
          old && (current.days !== old.days || current.profile !== old.profile);
        const assignment =
          mode === "rebase" &&
          old &&
          (current.target !== old.target || changedLoad)
            ? pendingAssignment(actions, i, task, old)
            : undefined;
        // Matching an intermediate value is not a receipt for our edit.
        // A confirmed prefix has already been removed by rebaseActions.
        if (matchedLoads.has(cmd.id) && current.days !== cmd.days)
          throw Error("最新工作量只与草稿的中间步骤一致，请核对后重新估算");
        if (mode === "rebase" && changedLoad) {
          const match = matchingEffort(
            actions,
            i,
            cmd.id,
            current,
            estimateGraphs,
            assignment,
          );
          if (match > i) {
            effortThrough.set(cmd.id, match);
            continue;
          }
        }
        if (
          !old ||
          (current.target !== old.target &&
            !(assignment && current.days === cmd.days)) ||
          (!derivedDates.has(cmd.id) && current.start !== old.start) ||
          (!derivedProfiles.has(cmd.id) &&
            current.profile !==
              (current.days === cmd.days
                ? (old.result ?? old.profile)
                : old.profile)) ||
          (current.days !== old.days && current.days !== cmd.days)
        )
          throw Error("原工作量、人选或排期已变化，请核对后重新估算");
        currentLayout ??= normalizeStudio(data, project);
        cmd = { ...cmd, intent: current };
      }
      if (cmd.kind === "move") {
        // A shift preserves offsets from the earliest member. A changed
        // anchor could silently move every other task, even after a split.
        const project = data.projects.find((p) => p.id === base.pid);
        if (!project) throw Error("当前项目已移除");
        beforeMove = currentTree ??= indexTree(project);
        const ids = cmd.ids;
        const { byId } = beforeMove;
        const starts = ids.map((id) => byId.get(id)?.task?.start ?? "");
        const original = cmd.intent;
        if (
          !original ||
          original.starts.length !== ids.length ||
          starts.some(
            (date, i) =>
              date !== original.starts[i] && !derivedDates.has(ids[i]),
          )
        )
          throw Error(
            "批次排期状态或日期已变化，请核对各项日期后重新选择落位方式",
          );
        cmd = { ...cmd, intent: { ...original, starts } };
      }
      if (
        cmd.kind === "release" ||
        cmd.kind === "assign" ||
        cmd.kind === "fix"
      ) {
        const project = data.projects.find((p) => p.id === base.pid);
        if (!project) throw Error("当前项目已移除");
        const ids = cmd.kind === "fix" ? [cmd.id] : cmd.ids;
        const layout = currentLayout ??= normalizeStudio(data, project);
        const tree = currentTree ??= indexTree(project);
        const current = bookings(tree, layout, ids);
        const nextOwner = cmd.kind === "release" ? "" : cmd.owner;
        const original = cmd.intent;
        if (cmd.kind === "assign") {
          const chain =
            mode === "rebase"
              ? pendingReassignments(actions, i, cmd, current)
              : undefined;
          const last = chain?.following.at(-1) ?? i;
          const review = reviewAssignment(
            chain?.command ?? cmd,
            tree,
            layout,
            current,
            (task) => {
              if ((effortThrough.get(task.id) ?? 0) > last) return true;
              // A receipt may have removed the earlier edit. Verify the
              // later estimate and intervening use against the current task.
              return (
                mode === "rebase" &&
                matchingEffort(
                  actions,
                  last,
                  task.id,
                  estimateOf(task, task.days),
                  estimateGraphs,
                ) > last
              );
            },
          );
          if (review && "changedOwners" in review) {
            if (chain)
              for (const step of chain.following) completedAssignments.add(step);
            for (const id of review.changedOwners) matchedOwners.add(id);
            continue;
          }
          if (chain)
            throw Error("最新改派结果与草稿不同，请核对后重新选择执行项");
          assignedGroups = review?.batches;
          checkLoads();
        }
        if (
          ids.some(
            (id, i) =>
              matchedOwners.has(id) && current.items[i].owner !== nextOwner,
          )
        )
          throw Error("负责人已由其他版本指定，请核对后再改派或清除排期");
        if (
          !original ||
          original.items.length !== current.items.length ||
          current.items.some((item, i) => {
            const old = original.items[i];
            return (
              old.owner !== item.owner ||
              (old.start !== item.start && !derivedDates.has(ids[i])) ||
              JSON.stringify(old.fixed) !== JSON.stringify(item.fixed)
            );
          })
        )
          throw Error(
            "负责人、排期日期或固定投入已变化，请核对后重新选择执行项",
          );
        if (!sameGroups(original.batches, current.batches))
          throw Error("所选执行项的批次已变化，请核对后重新选择");
        cmd = { ...cmd, intent: current };
      }
      if (cmd.kind === "link" || cmd.kind === "unlink") {
        const project = data.projects.find((p) => p.id === base.pid);
        if (!project) throw Error("当前项目已移除");
        const { byId } = currentTree ??= indexTree(project);
        if (byId.get(cmd.id)?.task && byId.get(cmd.target)?.task) {
          const sourceId = cmd.id;
          const saved = byId
            .get(cmd.target)!
            .task!.predecessors?.find((edge) => edge.id === sourceId);
          const key = JSON.stringify([sourceId, cmd.target]);
          if (matchedEdges.has(key))
            throw Error("此依赖已在其他版本调整，请核对后重新选择");
          if (cmd.kind === "unlink" ? !saved : saved) {
            if (
              saved &&
              ((saved.type ?? "FS") !== "FS" || saved.lag !== 0 || saved.gate)
            )
              throw Error("这两项之间已有不同的依赖，请先核对最新关系");
            matchedEdges.add(key);
            continue;
          }
        }
      }
      // Assignment intent now contains the bookings just verified above.
      // No incoming dated work means no ledger or scope projection is needed.
      const next =
        cmd.kind === "effort" ||
        cmd.kind === "priority" ||
        (cmd.kind === "assign" && !incomingTasks(cmd).length)
          ? execute(data, base.pid, base.day, cmd, currentLayout, dependents)
          : run(data, base.pid, base.day, cmd);
      if (mode === "rebase" && cmd.kind === "effort" && next === data)
        matchedLoads.set(cmd.id, cmd.days);
      if (cmd.kind === "fix" && matchedLoads.has(cmd.id)) {
        const project = next.projects.find((p) => p.id === base.pid)!;
        if (
          indexTree(project).byId.get(cmd.id)?.task?.days !==
          matchedLoads.get(cmd.id)
        )
          throw Error(
            "最新工作量只与草稿的中间步骤一致，固定投入会改变总量，请核对后重新设置",
          );
      }
      // A compacted sequence runs on the original version, but it can
      // change the groups left by a cut even if a later release hides it.
      if (
        mode !== "restore" &&
        (cmd.kind === "assign" || cmd.kind === "fix" || cmd.kind === "split")
      )
        checkRegroup(
          command,
          next.projects.find((p) => p.id === base.pid)!.studio!,
          assignedGroups,
        );
      if (cmd.kind === "link" && mode === "rebase") {
        const project = data.projects.find((p) => p.id === base.pid)!;
        const before = (currentLayout ??= normalizeStudio(data, project)).order;
        const order = next.projects.find((p) => p.id === base.pid)!.studio!
          .order;
        let ranks: Map<string, number> | undefined;
        order.forEach((id, i) => {
          if (before[i] === id) return;
          // Rank is specific to each step. The feature tree is unchanged
          // throughout replay, and forward links need no labels at all.
          ranks ??= new Map(before.map((key, n) => [key, n + 1]));
          linkLabel ??= studioLabels(initialTree ?? indexTree(project));
          linkReview.push({
            step,
            id,
            name: linkLabel(id, true),
            from: ranks.get(id)!,
            to: i + 1,
          });
        });
      }
      if (cmd.kind === "move" || cmd.kind === "assign") {
        for (const id of cmd.kind === "move" ? cmd.ids : reassignedDates(cmd)) {
          derivedDates.add(id);
          if (cmd.kind === "assign" || cmd.refit || !cmd.intent?.scheduled)
            derivedProfiles.add(id);
        }
      }
      if (next !== data) {
        // Use the validated result order and groups, never the selection
        // from before the edit. Priority alone leaves the task tree intact.
        const edited = next.projects.find((p) => p.id === base.pid)!;
        if (onRank && changesRank(cmd)) onRank(step, edited.studio!.order);
        currentLayout =
          cmd.kind === "assign" ||
          cmd.kind === "effort" ||
          cmd.kind === "priority"
            ? edited.studio
            : undefined;
        if (cmd.kind !== "priority") currentTree = undefined;
        if (cmd.kind === "link" || cmd.kind === "unlink") successors = undefined;
        if (beforeMove) onMove?.(step, pending.length + 1, beforeMove.byId);
        if (past) {
          if (past.length === STUDIO_UNDO_LIMIT) past.shift();
          past.push({
            project: data.projects.find((p) => p.id === base.pid)!,
            actions: pending.slice(),
          });
        }
        steps.push(step);
        if (cmd.kind === "assign") currentTree = indexTree(edited);
        pending.push(recordResult(cmd, edited, currentTree));
      }
      data = next;
    }
  } catch (e) {
    throw Error(
      "第 " +
        step +
        " 步未完成。" +
        (e instanceof Error ? e.message : "请核对草稿操作"),
    );
  }
  const project = data.projects.find((p) => p.id === base.pid);
  if (!project) throw Error("当前项目已移除");
  const draft: Draft = {
    project,
    actions: pending,
    ...(linkReview.length ? { linkReview } : {}),
  };
  return { draft, steps };
}
export function placementSignature(t: Task | undefined, includeDays = true) {
  return (
    t &&
    JSON.stringify(
      [
        t.start,
        includeDays ? t.days : undefined,
        t.rate,
        t.profile,
        t.delivery,
        t.mode,
      ],
      comparable,
    )
  );
}

// Compare each affected field independently. A new date on A does not
// mean the user intended to change A's incoming edges or priority.
function effects(project: Project, layout: StudioLayout) {
  const rank = new Map(layout.order.map((id, i) => [id, i]));
  const { byId } = indexTree(project);
  const batch = new Map<string, string>();
  for (const group of layout.batches) {
    const key = JSON.stringify(group);
    for (const id of group) batch.set(id, key);
  }
  const fixed = new Map(
    layout.fixed.map((f) => [f.id, [f.from, f.to, f.rate]]),
  );
  function edge(id: string, target: string) {
    const pred = byId.get(target)?.task?.predecessors?.find((p) => p.id === id);
    return pred && dependencySignature([pred]);
  }
  function placement(id: string, includeDays = true) {
    return placementSignature(byId.get(id)?.task, includeDays);
  }
  function assignment(id: string) {
    return JSON.stringify([
      byId.get(id)?.task?.owner,
      fixed.get(id),
      batch.get(id),
    ]);
  }
  const owner = (id: string) => byId.get(id)?.task?.owner;
  const effort = (id: string) => byId.get(id)?.task?.days;
  return { rank, edge, placement, assignment, owner, fixed, effort };
}

// Keep local undo history intact. Only omit cancelled steps if replaying
// the rest on the original version reproduces the entire local result.
export function rebaseActions(
  base: Base,
  draft: Draft & { past?: readonly Draft[] },
  skip = 0,
) {
  const actions = draft.actions.slice(skip).map((cmd, i) => ({
    ...cmd,
    draftStep: (draft.stepOffset ?? 0) + skip + i + 1,
  }));
  if (!actions.length) return actions;
  const original = skip
    ? replay(base, draft.actions.slice(0, skip), true).project
    : base.data.projects.find((p) => p.id === base.pid)!;
  const layout = normalizeStudio(base.data, original);
  const remaining = compactActions(
    base,
    draft,
    skip,
    original,
    layout,
    actions,
  );
  // Only refits, first placements and fixed bookings replace a curve. Check
  // each member once against the version before these steps, even if a later
  // split cancels just one member's move. Local intermediate curves can change.
  const loadOwners = new Map<string, string | undefined>();
  const lastMove = new Map<string, number>();
  const releasedFixed = new Map<string, number>();
  const originalFixed = new Set(layout.fixed.map((entry) => entry.id));
  const repeated = new Set<string>();
  const { byId } = indexTree(original);
  const reviewed = remaining.map((cmd): ReplayCommand => {
    if (cmd.kind === "release") {
      for (const [i, id] of cmd.ids.entries()) {
        if (lastMove.has(id)) repeated.add(id);
        if (cmd.intent?.items[i]?.fixed) releasedFixed.set(id, cmd.draftStep!);
      }
    }
    const reassign = cmd.kind === "assign" ? reassignedDates(cmd) : [];
    if (cmd.kind === "move" || cmd.kind === "assign") {
      for (const id of cmd.kind === "move" ? cmd.ids : reassign) {
        // A single move may follow a cleared date or temporary reassignment.
        const initial = byId.get(id)?.task;
        if (
          lastMove.has(id) ||
          (initial?.start &&
            (cmd.kind === "assign"
              ? cmd.owner !== initial.owner
              : !cmd.intent?.scheduled || cmd.intent.owner !== initial.owner))
        )
          repeated.add(id);
        lastMove.set(id, cmd.draftStep!);
      }
    }
    if (
      cmd.kind !== "fix" &&
      (cmd.kind !== "assign" || !reassign.length) &&
      (cmd.kind !== "move" || (!cmd.refit && cmd.intent?.scheduled))
    )
      return cmd;
    const ids =
      cmd.kind === "fix"
        ? [cmd.id]
        : cmd.kind === "assign"
          ? reassign
          : cmd.ids;
    const owner = cmd.kind === "move" ? cmd.intent?.owner : cmd.owner;
    const originalLoads: [string, string][] = [];
    // Compare to the original reservation, even after a local release.
    // The first edit or release checks its owner and interval against
    // normalizeStudio, including the exact total for the latest calendar.
    const editingFixed = cmd.kind === "fix" && originalFixed.has(cmd.id);
    for (const id of ids) {
      if (!editingFixed && !loadOwners.has(id))
        originalLoads.push([id, loadSignature(byId.get(id)?.task)]);
      loadOwners.set(id, owner);
    }
    return originalLoads.length ? { ...cmd, originalLoads } : cmd;
  });
  // Both refits and plain shifts may be inseparable from a peer's move.
  // Shifts preserve the curve but their offsets depend on the work calendar.
  if (repeated.size || releasedFixed.size) {
    const final = indexTree(draft.project);
    const placementChecks: PlacementCheck[] = [];
    // Once released, the old fixed interval must not resize the task,
    // including when the user has since reassigned or rescheduled it.
    const fixed = new Set(draft.project.studio?.fixed.map((f) => f.id));
    for (const [id, step] of releasedFixed) {
      const task = final.byId.get(id)?.task;
      if (task && !fixed.has(id))
        placementChecks.push({
          kind: "releasedFixed",
          id,
          step,
          days: task.days,
        });
    }
    for (const id of repeated) {
      const before = byId.get(id)?.task;
      const after = final.byId.get(id)?.task;
      // A retained batch refit can outlive a split. Releasing one member
      // clears dates, not its load. Do not change that undated curve just
      // because the scheduled peers now have a different capacity budget.
      if (after && !after.start && loadOwners.has(id)) {
        placementChecks.push({
          id,
          step: lastMove.get(id)!,
          kind: "cleared",
          load: loadSignature(after),
        });
        continue;
      }
      // Refitting for a new assignee is intentional even when dates match.
      // Changing the owner after a refit does not change whose load it used.
      if (
        after?.owner &&
        before?.owner !== after.owner &&
        loadOwners.get(id) === after.owner
      )
        continue;
      if (placementSignature(before) === placementSignature(after))
        placementChecks.push({ kind: "restored", id, step: lastMove.get(id)! });
    }
    if (placementChecks.length)
      reviewed[0] = { ...reviewed[0], placementChecks };
  }
  const origin = skip ? { ...base, data: replace(base.data, original) } : base;
  if (remaining.some((cmd) => cmd.kind === "effort" && cmd.intent?.start))
    reviewed[0] = { ...reviewed[0], effortOrigin: origin.data.projects };
  if (draft.project.studio && reviewed.some(changesRank)) {
    reviewed[0] = {
      ...reviewed[0],
      rankCheck: {
        before: layout.order,
        intended: draft.project.studio.order,
        origin,
      },
    };
  }
  return reviewed;
}

function compactActions(
  base: Base,
  draft: Draft & { past?: readonly Draft[] },
  skip: number,
  original: Project,
  layout: StudioLayout,
  actions: ReplayCommand[],
) {
  const { project } = draft;
  if (actions.length < 2 || !project.studio) return actions;
  const before = effects(original, layout),
    after = effects(project, project.studio);
  const estimates = new Set(
    actions.flatMap((c) => (c.kind === "effort" ? [c.id] : [])),
  );
  const moved = (id: string) => {
    const includeDays = !estimates.has(id);
    return (
      before.placement(id, includeDays) !== after.placement(id, includeDays)
    );
  };
  const assigned = (id: string) =>
    before.assignment(id) !== after.assignment(id);
  const bookingChanged = (id: string) => moved(id) || assigned(id);
  const keep = (c: ReplayCommand) => {
    switch (c.kind) {
      case "effort":
        return before.effort(c.id) !== after.effort(c.id);
      case "priority":
        return (
          before.rank.get(c.id)! < before.rank.get(c.target)! !==
          after.rank.get(c.id)! < after.rank.get(c.target)!
        );
      case "link":
      case "unlink":
        return before.edge(c.id, c.target) !== after.edge(c.id, c.target);
      case "assign":
        return c.ids.some(c.refit ? bookingChanged : assigned);
      case "move":
        return c.ids.some(moved);
      case "release":
        return c.ids.some(bookingChanged);
      case "fix":
        // Try removing a temporary fixed interval before replaying the
        // release. Keep it if doing so changes the verified local result.
        return after.fixed.has(c.id) && bookingChanged(c.id);
      default:
        return true;
    }
  };
  const remaining = actions.filter(keep);
  if (remaining.length === actions.length) return actions;

  function verified(stepsToKeep: ReplayCommand[]) {
    // If only a tail cancelled out, undo already holds the exact result of
    // the retained prefix. Require the same command objects and the entire
    // project signature. A different branch must be replayed from scratch.
    if (
      !skip &&
      draft.past &&
      stepsToKeep.every((cmd, i) => cmd === actions[i])
    ) {
      const prior = draft.past.find(
        (entry) =>
          entry.actions.length === stepsToKeep.length &&
          entry.actions.every((cmd, i) => cmd === draft.actions[i]),
      );
      if (
        prior &&
        projectSignature(prior.project, prior.project.studio ?? layout) ===
          projectSignature(project)
      )
        return stepsToKeep;
    }
    try {
      const start = skip
        ? { ...base, data: replace(base.data, original) }
        : base;
      // Reconstruct temporary dates and owners on the ORIGINAL plan only.
      // A manual shift preserves the curve. A refit or first placement
      // depends on the selected owner's capacity and cannot be rebound.
      const candidate = stepsToKeep.map((c) => {
        if (c.kind === "assign")
          return { ...c, intent: undefined, result: undefined };
        // A cancelled transfer can leave the temporary owner's ID in a
        // pending estimate. Rebind only on the original plan, and accept
        // the shorter sequence only if the entire project still matches.
        if (
          c.kind === "effort" &&
          c.intent &&
          !c.intent.start &&
          before.owner(c.id) === after.owner(c.id)
        )
          return { ...c, intent: undefined };
        // A cancelled placement no longer supplies the release dates.
        // Recapture them here on the original version only. The new plan
        // must still pass the normal owner/date/batch checks on replay.
        if (c.kind === "release") return { ...c, intent: undefined };
        if (c.kind === "move" && c.intent?.scheduled && !c.refit) {
          const owner = before.owner(c.ids[0]);
          if (
            owner &&
            owner !== c.intent.owner &&
            c.ids.every(
              (id) => before.owner(id) === owner && after.owner(id) === owner,
            )
          )
            return { ...c, intent: { ...c.intent, owner } };
        }
        return c;
      });
      const { draft: result, steps } = replaySteps(start, candidate, "verify");
      if (
        projectSignature(result.project, result.project.studio ?? layout) ===
        projectSignature(project)
      )
        return result.actions.map((cmd, i) => ({
          ...cmd,
          draftStep: steps[i],
        }));
    } catch {
      // An intervening operation depended on the temporary state.
    }
  }
  const compact = verified(remaining);
  if (compact) return compact;

  // A drag past B and C followed by one step back changes A/B, not A/C.
  // The endpoint test above removes both A/C commands. A temporary link
  // can also leave a real priority change. Retain both sides of these
  // operations, then verify the entire result without unrelated round trips.
  const crossed = new Set<string>();
  let highest = -1;
  for (const [i, id] of project.studio.order.entries()) {
    const prior = before.rank.get(id)!;
    // Even at the same index, a different set of preceding rows matters.
    if (prior !== i || highest > i) crossed.add(id);
    highest = Math.max(highest, prior);
  }
  // Multiple drags may use the same intermediate anchor. Follow those
  // operations together, using the same batch boundary as moveStudioPriority.
  const neighbors = new Map<string, Set<string>>();
  function pair(a: string, b: string) {
    if (a === b) return;
    if (!neighbors.has(a)) neighbors.set(a, new Set());
    if (!neighbors.has(b)) neighbors.set(b, new Set());
    neighbors.get(a)!.add(b);
    neighbors.get(b)!.add(a);
  }
  for (const c of actions) {
    if (c.kind !== "priority" && c.kind !== "link" && c.kind !== "unlink")
      continue;
    pair(c.id, c.target);
    if (
      c.kind === "priority" &&
      c.intent &&
      !c.intent.source.includes(c.target)
    ) {
      for (const id of c.intent.source) pair(c.id, id);
      for (const id of c.intent.destination) pair(c.target, id);
    }
  }
  function includeConnected(ids: Set<string>) {
    // Set iteration visits entries appended during traversal.
    for (const id of ids) {
      for (const peer of neighbors.get(id) ?? []) ids.add(peer);
    }
  }
  // Cutting B from BAC leaves AC together, while cutting it from ABC
  // separates them. Restore the temporary ranks needed by retained cuts
  // without reinstating unrelated cancelled drags.
  for (const c of remaining) {
    if (c.kind !== "split" && c.kind !== "fix") continue;
    const source = cutSource(c);
    if (!source || source.length < 3) continue;
    const cut = source.indexOf(c.id);
    const originalRank = before.rank.get(c.id)!;
    for (const [i, id] of source.entries()) {
      if (i < cut !== before.rank.get(id)! < originalRank) {
        crossed.add(c.id);
        crossed.add(id);
      }
    }
  }
  includeConnected(crossed);
  const retained = new Set(remaining);
  const expanded = actions.filter(
    (c) =>
      retained.has(c) ||
      ((c.kind === "priority" || c.kind === "link" || c.kind === "unlink") &&
        crossed.has(c.id)),
  );
  if (expanded.length === actions.length) return actions;
  if (expanded.length > remaining.length) {
    const result = verified(expanded);
    if (result) return result;
  }
  // A retained placement can depend on an intermediate owner, a release
  // or a move before a split. Follow the affected tasks, not the people:
  // sharing capacity must not bring back unrelated cancelled refits.
  function bookingIds(c: ReplayCommand) {
    switch (c.kind) {
      case "move":
      case "assign":
      case "release":
        return c.ids;
      case "effort":
      case "fix":
        return [c.id];
      default:
        return [];
    }
  }
  const placements = new Set<string>();
  neighbors.clear();
  for (const c of actions) {
    const ids = bookingIds(c);
    for (const id of ids) {
      pair(ids[0], id);
      if (retained.has(c)) placements.add(id);
    }
  }
  includeConnected(placements);
  const kept = new Set(expanded);
  const intact = actions.filter(
    (c) => kept.has(c) || bookingIds(c).some((id) => placements.has(id)),
  );
  if (intact.length === actions.length || intact.length === expanded.length)
    return actions;
  return verified(intact) ?? actions;
}
// A studio command cannot rename nodes or change the feature tree. Resolve
// duplicate paths once per base revision, even for disconnected projects.
export function createStudioBoard(base: Data, original: Project, day: string) {
  // A workspace only changes bookings, priority and links. The tree and
  // calendar belong to this revision. Edits copy each affected task.
  const path = dependencyLabels(
    dependencyGraph(base.projects).sources,
    original.marks,
  ).path;
  const label = studioLabels(indexTree(original));
  const plans = new WeakMap<Task, ReturnType<typeof schedule>>();
  const planFor: typeof schedule = (task, calendar) => {
    const known = plans.get(task);
    if (known) return known;
    const plan = schedule(task, calendar);
    plans.set(task, plan);
    return plan;
  };
  return (project: Project) => {
    const data = replace(base, project);
    return makeStudio(
      data,
      project,
      day,
      studioScope(data, project.id),
      path,
      label,
      planFor,
    );
  };
}

function frozenToLimit(project: Project, data: Data) {
  return (
    project.freezeUntil &&
    !workingDays(add(project.freezeUntil, 1), data.calendar, 1).next().value
  );
}

export function makeStudio(
  data: Data,
  project: Project,
  day: string,
  scope = data,
  path?: (id: string, short?: boolean) => string,
  labels?: ReturnType<typeof studioLabels>,
  planFor = schedule,
) {
  const model = analyze(scope, planFor),
    { rows: risks, graph } = groupSchedule(scope, model),
    layout = normalizeStudio(scope, project, graph),
    tree = indexTree(project);
  const label = labels ?? studioLabels(tree);
  const ranks = new Map(layout.order.map((id, i) => [id, i]));
  const batches = new Map<string, string[]>(),
    fixed = new Map(layout.fixed.map((x) => [x.id, x]));
  const numbers = new Map<string, number>();
  layout.batches.forEach((ids, index) =>
    ids.forEach((id) => {
      batches.set(id, ids);
      numbers.set(id, index);
    }),
  );
  const dependencyPath =
    path ?? dependencyLabels(graph.sources, project.marks).path;
  const qualified = new Map<string, Set<string>>();
  function predecessorName(target: string, source: string) {
    if (!tree.byId.has(source)) return dependencyPath(source);
    const name = label(source, true);
    if (!name.includes("/")) return name;
    const rules = risks.get(target)?.rules;
    if (!rules || rules.length < 2) return name;
    let expanded = qualified.get(target);
    if (!expanded) {
      // A literal local name can equal an external path. Expanding it might
      // expose another collision. Follow that chain once per target.
      expanded = new Set<string>();
      const pending: string[] = [];
      for (const { id } of rules) if (!tree.byId.has(id)) pending.push(id);
      qualified.set(target, expanded);
      if (!pending.length) return name;
      const local = new Map<string, string>();
      for (const { id } of rules)
        if (tree.byId.has(id)) local.set(labelKey(label(id, true)), id);
      for (const id of pending) {
        const match = local.get(labelKey(dependencyPath(id)));
        if (match && !expanded.has(match)) {
          expanded.add(match);
          pending.push(match);
        }
      }
    }
    return expanded.has(source) ? dependencyPath(source) : name;
  }
  function predecessorLabel(
    id: string,
    rule: Rule,
    format = dependencyTaskLabel,
  ) {
    const source = format(predecessorName(id, rule.source.id));
    // A direct rule and rules inherited from several ancestors can all
    // constrain the same task, even on exactly the same date.
    if (rule.target.id === id) return source;
    return source + "（继承自" + quoteLabel(label(rule.target.id, true)) + "）";
  }
  // Assigning someone new may require bookings outside the board's current
  // scope. Share that full model across all candidates in this draft.
  let allBookings = scope === data ? model : undefined;
  const candidateModel = () => (allBookings ??= analyze(data, planFor));
  const phases = phaseRanges(project);
  const freezeNotice = frozenToLimit(project, data)
    ? `项目冻结至 ${project.freezeUntil}，此后没有可排期的工作日。请调整冻结日期或工作日历。`
    : "";
  const task = (id: string) => tree.byId.get(id)!.task!;
  const person = (id: string) => model.memberNames.get(id) || "未指派";
  function roleWarning(required: string | undefined, owner: string) {
    const role = model.people.get(owner)?.role;
    if (!owner || matchesRole(required, role ?? "")) return "";
    return (
      "角色不匹配 · 需要" +
      required +
      "，" +
      person(owner) +
      (role ? "的角色为" + role : "尚未设置角色")
    );
  }
  const blocked = new Map<string, string>(),
    issues = new Map<string, string[]>(),
    released = new Map<string, { days: Set<string>; cents: number }>(),
    dates = new Map<string, Map<string, number>>();
  const edges: {
    id: string;
    target: string;
    type: string;
    bad: boolean;
    lag: number;
    release: boolean;
    from: string;
    to: string;
  }[] = [];
  for (const id of layout.order) {
    const t = task(id),
      r = risks.get(id)!,
      item = model.items.get(id)!;
    blocked.set(
      id,
      studioBlocked(t, project, data.calendar, day, () => item),
    );
    dates.set(id, new Map(item.slots.map((s) => [s.day, s.load])));
    if (t.delivery?.freeDevelopment || t.delivery?.freeRepair) {
      const days = new Set<string>();
      let cents = 0;
      for (const slot of item.slots) {
        if (slot.load <= 0 || reserved(t, item.release, slot.day)) continue;
        days.add(slot.day);
        cents += Math.round(slot.load * 100);
      }
      if (days.size) released.set(id, { days, cents });
    }
    const notes: string[] = [];
    let directConflicts: Set<string> | undefined;
    for (const v of r.violations) {
      // Inherited rules also produce notes, but only direct links are drawn.
      if (v.rule.target.id === id)
        (directConflicts ??= new Set()).add(v.rule.source.id);
      const earliest = v.requiredDate;
      notes.push(
        (v.days === null && earliest ? "本项未排期，" : "") +
          "前置" +
          predecessorLabel(id, v.rule, quoteLabel) +
          (v.days === null && !earliest
            ? "日期未定"
            : earliest
              ? "，最早" +
                (v.rule.type[1] === "S" ? "开工 " : "完成 ") +
                earliest
              : "，日期冲突"),
      );
    }
    if (!t.actual && r.due && r.deadlines.length && r.due > r.deadlines[0].date)
      notes.push("阶段截止 " + r.deadlines[0].date + "，预计 " + r.due);
    for (const cell of model.errors.get(id) ?? [])
      notes.push(
        person(cell.person.id) +
          " " +
          cell.day +
          " 超出 " +
          fmt(cell.used - cell.limit) +
          " 人日",
      );
    if (notes.length) issues.set(id, notes);
    for (const pred of t.predecessors ?? []) {
      const type = pred.type ?? "FS";
      const source = risks.get(pred.id);
      edges.push({
        from:
          (type[0] === "S"
            ? source?.first
            : pred.gate
              ? source?.release
              : source?.due) ?? "",
        to: dependencyTarget(type, r),
        id: pred.id,
        target: id,
        type,
        lag: pred.lag,
        release: !!pred.gate,
        bad: directConflicts?.has(pred.id) ?? false,
      });
    }
  }
  function batchSummary(ids: readonly string[]) {
    let start = "",
      end = "",
      days = 0;
    for (const id of ids) {
      const row = model.items.get(id)!;
      if (row.start && (!start || row.start < start)) start = row.start;
      if (row.end > end) end = row.end;
      days += row.task.days;
    }
    return { start, end, days: fmt(days) };
  }
  return {
    data,
    project,
    day,
    layout,
    tree,
    model,
    candidateModel,
    freezeNotice,
    fixedBlock(id: string) {
      return (
        freezeNotice ||
        blocked.get(id) ||
        (task(id).delivery ? "双阶段交付不能直接改为固定投入" : "")
      );
    },
    ranks,
    dependencyPath,
    predecessorLabel,
    label,
    batches,
    fixed,
    numbers,
    risks,
    phases,
    task,
    person,
    roleWarning,
    blocked,
    issues,
    edges,
    dates,
    released,
    batchSummary,
  };
}
export type Studio = ReturnType<typeof makeStudio>;

function dependencyTarget(type: string, risk: DependencyRisk) {
  return type[1] === "S" ? risk.first : risk.due;
}

// Focus the same date as the first listed issue. Actual completion can be
// outside the planned bar, and a zero-load first day is not a start gate.
export function riskDate(ctx: Studio, id: string) {
  const item = ctx.model.items.get(id)!;
  const risk = ctx.risks.get(id)!;
  const violation = risk.violations[0];
  if (violation)
    return dependencyTarget(violation.rule.type, risk) || item.start;
  if (
    !item.task.actual &&
    risk.deadlines.length &&
    risk.due > risk.deadlines[0].date
  )
    return risk.due;
  return ctx.model.errors.get(id)?.[0]?.day ?? item.start;
}
export const code = (n: number) =>
  String.fromCharCode(65 + (n % 26)) +
  (n >= 26 ? String(Math.floor(n / 26) + 1) : "");
export function monthEnd(month: string) {
  return new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0),
  )
    .toISOString()
    .slice(0, 10);
}
export function monthDays(month: string, data: Data, rest: boolean) {
  const from = month + "-01",
    to = monthEnd(month);
  const all = range(diff(to, from) + 1).map((i) => add(from, i));
  const visible = all.filter((d) => rest || work(d, data.calendar));
  return visible.length ? visible : all;
}
// A confirmed placement only changes the visible month when its entire
// focused bar falls outside the current month.
export function placementOutsideMonth(
  month: string,
  plan: { start: string; end: string },
) {
  return (
    !!plan.start &&
    (plan.start.slice(0, 7) > month || plan.end.slice(0, 7) < month)
  );
}

export function suggestDay(
  ctx: Studio,
  ids: string[],
  start: string,
  simulatedEnds?: ReadonlyMap<string, string>,
) {
  const { layout, ranks, day, project, model, fixed } = ctx;
  if (ctx.freezeNotice) return "";
  // Assignment can split a selection at every dated item. The first
  // pending batch uses the very same anchor as selecting it after assignment.
  const first = ids.find((id) => !ctx.task(id).start) ?? ids[0];
  let last = "";
  for (let i = (ranks.get(first) ?? 0) - 1; i >= 0; i--) {
    const id = layout.order[i];
    if (fixed.has(id)) continue;
    last = simulatedEnds?.get(id) ?? model.items.get(id)?.end ?? "";
    if (last) break;
  }
  const { base } = planningWindow(project, { today: day, from: start });
  const wanted = last >= base && last < project.to ? add(last, 1) : base;
  return validDate(wanted) ? wanted : "";
}
export function describeChanges(base: Project, project: Project) {
  const tree = indexTree(base),
    next = indexTree(project);
  const changes: { id: string; before: Task; after: Task }[] = [];
  for (const [id, node] of next.byId) {
    const before = tree.byId.get(id)?.task,
      after = node.task;
    if (
      before &&
      after &&
      JSON.stringify(before, comparable) !== JSON.stringify(after, comparable)
    )
      changes.push({ id, before, after });
  }
  return changes;
}
