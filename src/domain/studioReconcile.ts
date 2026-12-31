import {
  containers,
  type Data,
  type Project,
  type StudioLayout,
  type Task,
} from "./plan.ts";
import { lockedInputsChanged } from "./protection.ts";
import { refreshStudioCalendar } from "./studioCalendar.ts";
import { normalizeStudio, studioGraph } from "./studioOrder.ts";
import { indexTree } from "./tree.ts";

// Ordering of object properties is not significant. Ordering of tasks is.
export function fixedEntries(layout: StudioLayout) {
  return layout.fixed.map(({ id, from, to, rate }) => [id, from, to, rate]);
}
export function studioSignature(layout?: StudioLayout) {
  return (
    layout &&
    JSON.stringify([layout.order, layout.batches, fixedEntries(layout)])
  );
}

// A leaf can become a summary, or a sole child can merge into its parent.
// Only the new direct edge carrying the same work may inherit the layout.
function followWork(
  before: Project,
  next: Project,
  layout: StudioLayout,
  origins: Map<string, string>,
) {
  const tasks = new Set(
    containers(next).flatMap((f) => f.tasks.map((t) => t.id)),
  );
  if (layout.order.every((id) => tasks.has(id))) return layout;
  const old = indexTree(before).byId;
  const current = indexTree(next).byId;
  const transfers = new Map<string, string>();
  for (const id of layout.order) {
    const source = old.get(id);
    if (!source?.task || tasks.has(id)) continue;
    const summary = current.get(id);
    let target: Task | undefined;
    if (summary) {
      // An existing sibling moved here is not a new execution item.
      const added = summary.children.filter((n) => !old.has(n.id));
      if (added.length === 1 && added[0].task?.splitFrom === id)
        target = added[0].task;
    } else {
      const parent = current.get(source.parentId)?.task;
      if (
        parent?.mergedFrom === id &&
        old.get(source.parentId)?.children.length === 1
      )
        target = parent;
    }
    const task = source.task;
    if (
      !target ||
      lockedInputsChanged(task, target) ||
      target.actual !== task.actual ||
      target.delivery?.actual !== task.delivery?.actual ||
      target.delivery?.repairing !== task.delivery?.repairing ||
      target.delivery?.releaseBaseline !== task.delivery?.releaseBaseline
    )
      continue;
    transfers.set(id, target.id);
    origins.set(target.id, id);
  }
  if (!transfers.size) return layout;
  const replace = (id: string) => transfers.get(id) ?? id;
  return {
    order: layout.order.map(replace),
    batches: layout.batches.map((group) => group.map(replace)),
    fixed: layout.fixed.map((f) => ({ ...f, id: replace(f.id) })),
  };
}

/** Called on a detached draft by both clients and the authoritative validator. */
export function reconcileStudio(before: Data | undefined, next: Data) {
  if (!next.projects.some((p) => p.studio)) return;
  const inherited = new Set<string>();
  if (before) {
    const previous = new Map(before.projects.map((p) => [p.id, p]));
    const origins = new Map<string, string>();
    for (const project of next.projects) {
      const old = previous.get(project.id);
      if (
        !project.studio ||
        !old?.studio ||
        studioSignature(project.studio) !== studioSignature(old.studio)
      )
        continue;
      inherited.add(project.id);
      project.studio = followWork(old, project, project.studio, origins);
    }
    refreshStudioCalendar(before, next, origins);
  }
  const graph = studioGraph(next);
  for (const project of next.projects) {
    if (!project.studio) continue;
    // Older plans and clients can contain one-item ranges. Validate those
    // strictly in their original representation, without rewriting unrelated
    // projects. New edits keep only groups with at least two members.
    const legacy = project.studio.batches.some((group) => group.length === 1);
    const normalized = normalizeStudio(next, project, graph, legacy);
    const supplied = studioSignature(project.studio);
    if (supplied === studioSignature(normalized)) continue;
    // A task editor can change the tree or reassign work without editing the
    // studio. Only inherited layouts can be repaired automatically. Never
    // accept a newly supplied layout that doesn't match the execution items.
    if (!inherited.has(project.id))
      throw Error(
        "「" +
          project.name +
          "」沉浸排期的优先级、连续批次或固定投入与执行项不一致",
      );
    project.studio = legacy
      ? normalizeStudio(next, project, graph)
      : normalized;
  }
}

// Reconciliation only splits existing groups. Index the original membership
// once, then collect surviving groups in their new priority order.
export function studioBatchSplits(before: string[][], after: string[][]) {
  const batches = before.filter((group) => group.length > 1);
  const survivors = batches.map(() => [] as string[][]);
  const byMember = new Map<string, string[][]>();
  batches.forEach((group, i) => {
    for (const id of group) byMember.set(id, survivors[i]);
  });
  for (const group of after) {
    if (group.length < 2) continue;
    byMember.get(group[0])?.push(group);
    for (const id of group) byMember.delete(id);
  }
  return batches.flatMap((members, i) => {
    const groups = survivors[i];
    if (groups.length === 1 && groups[0].length === members.length) return [];
    const detached = members.filter((id) => byMember.has(id));
    return [{ number: i + 1, detached, groups }];
  });
}

// A new local edge can connect two cross-project paths and thereby change
// another project's order. Show exactly the layout the save will reconcile.
export function affectedStudioLayouts(data: Data, current: string) {
  const others = data.projects.filter((p) => p.id !== current && p.studio);
  if (!others.length) return [];
  const graph = studioGraph(data);
  return others.flatMap((project) => {
    const before = project.studio!;
    const legacy = before.batches.some((group) => group.length === 1);
    if (
      legacy &&
      studioSignature(before) ===
        studioSignature(normalizeStudio(data, project, graph, true))
    )
      return [];
    const after = normalizeStudio(data, project, graph);
    return studioSignature(before) === studioSignature(after)
      ? []
      : [{ project, before, after }];
  });
}
