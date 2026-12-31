import type { StudioLayout, Task } from "../../domain/plan.ts";
import { samePlanValue } from "../../domain/planValue.ts";
import { needsAssignmentCapacity } from "../../domain/studioCapacity.ts";
import { studioLabels } from "../../domain/studioOrder.ts";
import type { indexTree } from "../../domain/tree.ts";

import type { Command } from "./draft.ts";

type Tree = ReturnType<typeof indexTree>;

export function selectedBatches(layout: StudioLayout, selected: Set<string>) {
  return layout.batches.filter((batch) => batch.some((id) => selected.has(id)));
}
export function bookings({ byId }: Tree, layout: StudioLayout, ids: string[]) {
  const fixed = new Map(layout.fixed.map((f) => [f.id, f]));
  const items = ids.map((id) => {
    const task = byId.get(id)?.task;
    if (!task) throw Error("执行项已变化，请重新选择");
    const period = fixed.get(id);
    return {
      owner: task.owner,
      start: task.start,
      fixed: period && [period.from, period.to, period.rate],
    };
  });
  return { items, batches: selectedBatches(layout, new Set(ids)) };
}

export type Bookings = ReturnType<typeof bookings>;

export type AssignmentCommand = {
  kind: "assign";
  ids: string[];
  owner: string;
  refit?: boolean;
  intent?: Bookings;
  result?: string;
};

export function incomingTasks(command: AssignmentCommand) {
  return command.ids.filter((_, i) => {
    const item = command.intent?.items[i];
    return !item || needsAssignmentCapacity(item, command.owner);
  });
}

// Reordering can join two formerly separate selections or split one, even
// when neither version had batches before assigning. Compare memberships,
// not the order of the batches or the priority inside each one.
export function sameGroups(original: string[][], current: string[][]) {
  original = original.filter((group) => group.length > 1);
  current = current.filter((group) => group.length > 1);
  if (original.length !== current.length) return false;
  const groupOf = new Map<string, string[]>();
  for (const group of original) for (const id of group) groupOf.set(id, group);
  return current.every((group) => {
    const before = groupOf.get(group[0]);
    return (
      before?.length === group.length &&
      group.every((id) => groupOf.get(id) === before)
    );
  });
}

// This order is part of the saved draft and its pending write receipts.
// Keep the positional representation here. Replay works with named fields.
const fields = [
  "id",
  "owner",
  "start",
  "days",
  "rate",
  "profile",
  "delivery",
  "mode",
] as const satisfies readonly (keyof Task)[];
type Item = Pick<Task, (typeof fields)[number]>;
type Result = Pick<StudioLayout, "batches" | "fixed"> & { items: Item[] };

function encode({ items, batches, fixed }: Result) {
  return JSON.stringify([
    items.map((item) => fields.map((field) => item[field])),
    batches,
    fixed,
  ]);
}

function decode(text: string, ids: string[]) {
  const invalid = () => Error("无法识别分人记录，请核对后重新选择执行项");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw invalid();
  }
  if (!Array.isArray(data) || data.length !== 3 || !data.every(Array.isArray))
    throw invalid();
  const [rows, batches, fixed] = data as [
    unknown[][],
    Result["batches"],
    Result["fixed"],
  ];
  if (
    !batches.every(Array.isArray) ||
    rows.length !== ids.length ||
    rows.some(
      (row, i) =>
        !Array.isArray(row) ||
        row.length !== fields.length ||
        row[fields.indexOf("id")] !== ids[i],
    )
  )
    throw invalid();
  // Regrouping and exact matches don't need to materialize the item list.
  function readItems(): Item[] {
    return rows.map((row) => {
      return Object.fromEntries(
        fields.map((field, i) => [field, row[i] ?? undefined]),
      ) as Item;
    });
  }
  return { readItems, batches, fixed };
}

function selectionResult(tree: Tree, layout: StudioLayout, ids: string[]) {
  const selected = new Set(ids);
  return {
    items: ids.map((id) => {
      const task = tree.byId.get(id)?.task;
      if (!task) throw Error("执行项已变化，请重新选择");
      return task;
    }),
    batches: selectedBatches(layout, selected),
    fixed: layout.fixed.filter((f) => selected.has(f.id)),
  };
}

export function assignmentResult(
  tree: Tree,
  layout: StudioLayout,
  ids: string[],
) {
  return encode(selectionResult(tree, layout, ids));
}

// Only a complete transfer between two pending selections is independent
// of capacity. Never skip a dated, fixed or unrecognized intermediate step.
function pendingGroupMatches(command: AssignmentCommand, next: Bookings) {
  const { ids, intent, owner, result } = command;
  if (
    !result ||
    intent?.items.length !== ids.length ||
    next.items.length !== ids.length ||
    intent.items.some((item) => item.start || item.fixed) ||
    next.items.some((item) => item.owner !== owner || item.start || item.fixed)
  )
    return false;
  const saved = decode(result, ids);
  return (
    !saved.fixed.length &&
    sameGroups(saved.batches, next.batches) &&
    saved.readItems().every((item) => item.owner === owner && !item.start)
  );
}

// A peer may already have assigned the entire pending selection to its
// final owner. Only combine transfers of that same selection. The final
// result still goes through the ordinary membership and load checks.
export function pendingReassignments(
  actions: readonly Command[],
  index: number,
  first: AssignmentCommand,
  current: Bookings,
) {
  const owner = current.items[0]?.owner;
  const before = first.intent;
  if (
    !owner ||
    !before ||
    // A round trip can leave only the new grouping for a peer to complete.
    (before.items.every((item) => item.owner === owner) &&
      sameGroups(before.batches, current.batches)) ||
    current.items.some(
      (item) => item.owner !== owner || item.start || item.fixed,
    )
  )
    return;
  const selected = new Set(first.ids);
  const following: number[] = [];
  let last = first;
  for (let i = index + 1; i < actions.length; i++) {
    const next = actions[i];
    // These edits don't assign people, reserve dates or change membership.
    // Only the matching assignments enter 'following'. The edits themselves
    // still run in sequence, including dependency and priority checks.
    if (
      next.kind === "effort" ||
      next.kind === "priority" ||
      next.kind === "link" ||
      next.kind === "unlink"
    )
      continue;
    // Unrelated operations retain their own step numbers, review and undo.
    if (!("ids" in next)) {
      if (
        selected.has(next.id) ||
        ("target" in next && selected.has(next.target))
      )
        break;
      continue;
    }
    if (!next.ids.some((id) => selected.has(id))) continue;
    if (
      next.kind !== "assign" ||
      next.ids.length !== selected.size ||
      !next.ids.every((id) => selected.has(id)) ||
      !next.intent ||
      !pendingGroupMatches(last, next.intent)
    )
      break;
    following.push(i);
    last = next;
  }
  if (!following.length || last.owner !== owner || !last.result) return;
  const byId = new Map(first.ids.map((id, i) => [id, before.items[i]]));
  const items = last.ids.map((id) => byId.get(id)!);
  return {
    following,
    command: { ...last, intent: { ...before, items } },
  };
}

// An unchanged owner can be part of the selection only for grouping.
// When the assignment already exists, protect only actual changes of owner.
export function reviewAssignment(
  command: AssignmentCommand,
  tree: Tree,
  layout: StudioLayout,
  current: Bookings,
  matchesLaterEstimate: (task: Task) => boolean,
) {
  const { ids, owner, intent, result } = command;
  if (result === undefined) return;
  const expected = decode(result, ids);
  const reapply = { batches: expected.batches };
  if (!current.items.every((item) => item.owner === owner)) return reapply;
  const changedOwners = ids.filter(
    (_, pos) => intent?.items[pos]?.owner !== owner,
  );
  if (!sameGroups(expected.batches, current.batches)) {
    if (changedOwners.length)
      throw Error("负责人一致，但分组与草稿不同，请核对后重新选择执行项");
    return reapply;
  }
  // Compare in the saved group order, including legacy singleton groups.
  const actual = selectionResult(
    tree,
    { ...layout, batches: expected.batches },
    ids,
  );
  if (result === encode(actual)) return { changedOwners };
  const items = expected.readItems();
  const incoming = incomingTasks(command);
  for (const [pos, task] of actual.items.entries()) {
    const saved = items[pos];
    if (
      task.days === saved.days &&
      task.rate === saved.rate &&
      samePlanValue(task.profile, saved.profile)
    )
      continue;
    // Only an independent estimate may replace the intermediate total and
    // curve. Every other field still has to match the saved assignment.
    if (
      task.rate !== saved.rate ||
      (task.start && incoming.length) ||
      !matchesLaterEstimate(task)
    ) {
      if (intent?.items[pos]?.owner !== owner)
        throw Error(
          `「${studioLabels(tree)(task.id, true)}」的负责人一致，但工作量或逐日投入与草稿不同，请核对后重新选择`,
        );
      return reapply;
    }
    items[pos] = { ...saved, days: task.days, profile: task.profile };
  }
  // Legacy drafts keep their original byte representation. A service save
  // can reorder delivery fields without changing any of the daily loads.
  if (
    samePlanValue(expected.batches, actual.batches) &&
    samePlanValue(expected.fixed, actual.fixed) &&
    items.every((saved, i) =>
      fields.every((field) =>
        samePlanValue(saved[field], actual.items[i][field]),
      ),
    )
  )
    return { changedOwners };
  return reapply;
}
