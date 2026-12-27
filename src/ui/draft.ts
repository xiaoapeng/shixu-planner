import {
  duration,
  trimProfile,
  type Feature,
  type Project,
  type Task,
} from "../domain/plan.ts";
import {
  canMoveTo,
  indexTree,
  moveNode,
  removeNode,
  taskList,
} from "../domain/tree.ts";

export type Draft = Task | Feature;
const fields = {
  name: ["name"],
  description: ["description"],
  color: ["color"],
  baseline: ["baseline"],
  constraints: ["predecessors", "milestoneId"],
  phaseDeadline: ["phaseDeadline"],
  skills: ["skills"],
  role: ["role"],
  locked: ["locked"],
  kind: ["kind"],
  owner: ["owner"],
  // Reassigning a finished task or mixing two allocation profiles can invalidate a plan.
  schedule: [
    "owner",
    "start",
    "days",
    "rate",
    "profile",
    "actual",
    "delivery",
    "mode",
    "waitDays",
    "waitUnit",
  ],
} as const;

export type Field = keyof typeof fields;

export function nodeKind(draft: Draft) {
  return draft.kind ?? ("tasks" in draft ? "L2" : "L3");
}

type PhaseIds = ReadonlySet<string>;
function edges(item: Draft, ids: PhaseIds, phases: boolean) {
  return (item.predecessors ?? []).filter((e) => ids.has(e.id) === phases);
}

// A graphical selection spans two persisted fields. Treat its start and
// finish as one choice when another editor saves a different range.
export function draftChanges(
  before: Draft,
  after: Draft,
  phaseIds?: PhaseIds,
): Field[] {
  return (Object.keys(fields) as Field[]).filter((field) => {
    if (field === "phaseDeadline")
      return (
        (!!phaseIds &&
          JSON.stringify(edges(before, phaseIds, true)) !==
            JSON.stringify(edges(after, phaseIds, true))) ||
        before.phaseDeadline?.id !== after.phaseDeadline?.id ||
        before.phaseDeadline?.advance !== after.phaseDeadline?.advance
      );
    if (field === "kind") return nodeKind(before) !== nodeKind(after);
    if (field === "owner")
      return "tasks" in before && (before.owner ?? "") !== (after.owner ?? "");
    if (field === "schedule" && "tasks" in before) return false;
    return fields[field].some((k) => {
      const a = (before as Partial<Task & Feature>)[k];
      const b = (after as Partial<Task & Feature>)[k];
      if (k === "predecessors" && phaseIds)
        return (
          JSON.stringify(edges(before, phaseIds, false)) !==
          JSON.stringify(edges(after, phaseIds, false))
        );
      if (k === "locked") return !!a !== !!b;
      if (k === "delivery") return JSON.stringify(a) !== JSON.stringify(b);
      if (k === "profile" || k === "skills" || k === "predecessors")
        return JSON.stringify(a ?? []) !== JSON.stringify(b ?? []);
      return (a ?? "") !== (b ?? "");
    });
  });
}

export function restoreField<T extends Draft>(
  draft: T,
  source: T,
  field: Field,
  phaseIds?: PhaseIds,
): T {
  const result = { ...draft };
  copyField(result, source, field);
  if (phaseIds && (field === "phaseDeadline" || field === "constraints")) {
    const phases = field === "phaseDeadline";
    const combined = [
      ...edges(phases ? draft : source, phaseIds, false),
      ...edges(phases ? source : draft, phaseIds, true),
    ];
    if (combined.length) result.predecessors = combined;
    else delete result.predecessors;
  }
  return result;
}

function copyField(result: Draft, source: Draft, field: Field) {
  for (const k of fields[field]) {
    if (Object.hasOwn(source, k))
      Reflect.set(result, k, Reflect.get(source, k));
    else Reflect.deleteProperty(result, k);
  }
}

export function mergeDraft<T extends Draft>(
  base: T,
  local: T,
  latest: T,
  pending: Field[] = [],
  phaseIds?: PhaseIds,
) {
  const changed = draftChanges(base, latest, phaseIds);
  const different = draftChanges(local, latest, phaseIds);
  const conflicts: Field[] = [];
  // The editor never owns child lists or sibling order. Start from the latest snapshot.
  let draft = latest;
  for (const field of draftChanges(base, local, phaseIds)) {
    if (!different.includes(field)) continue;
    if (changed.includes(field) || pending.includes(field))
      conflicts.push(field);
    draft = restoreField(draft, local, field, phaseIds);
  }
  return { draft, conflicts };
}

export function draftTarget(
  p: Project,
  project: string,
  id: string,
): Feature | undefined;
export function draftTarget(
  p: Project,
  project: string,
  id: string,
  parent: string,
): Task | undefined;
export function draftTarget(
  p: Project,
  project: string,
  id: string,
  parent: string,
  type: "feature",
): Feature | undefined;
export function draftTarget(
  p: Project,
  project: string,
  id: string,
  parent?: string,
  type?: "feature",
) {
  if (p.id !== project) return;
  if (parent === undefined || type === "feature") {
    const feature = p.features.find((f) => f.id === id);
    if ((feature?.parentId ?? "") === (parent ?? "")) return feature;
    return;
  }
  const tasks = parent
    ? p.features.find((f) => f.id === parent)?.tasks
    : p.rootTasks;
  return tasks?.find((t) => t.id === id);
}

export function taskToSave(
  task: Task,
  latest: Task | undefined,
  start: string,
) {
  const saved = { ...task };
  if (
    task.start !== latest?.start ||
    task.mode !== latest?.mode ||
    task.waitUnit !== latest?.waitUnit
  )
    saved.start = start;
  if (task.role !== latest?.role) saved.role = task.role?.trim() || undefined;
  if (task.mode || latest?.delivery?.actual) return saved;
  if (
    task.days !== latest?.days ||
    task.rate !== latest?.rate ||
    task.delivery?.repair !== latest?.delivery?.repair ||
    JSON.stringify(task.profile) !== JSON.stringify(latest?.profile)
  ) {
    const development = task.delivery
      ? {
          ...task,
          delivery: undefined,
          days: +(task.days - task.delivery.repair).toFixed(2),
        }
      : task;
    saved.profile = trimProfile(
      task.profile?.slice(0, duration(development)) ?? [],
    );
  }
  return saved;
}

// Called on App.change's private clone. An omitted original means creation,
// while "" identifies an existing node at the project root.
export function applyNodeDraft(
  p: Project,
  draft: Draft,
  {
    original,
    parent,
    tree,
    deleting,
  }: {
    original?: string;
    parent: string;
    tree: boolean;
    deleting?: boolean;
  },
) {
  const index = indexTree(p);
  const current = index.byId.get(draft.id);
  const summary = "tasks" in draft;
  if (original === undefined) {
    if (!draft.id || draft.id === p.id || current || deleting)
      throw Error("请核对新节点编号");
  } else if (
    !current ||
    current.parentId !== original ||
    !!current.feature !== summary
  ) {
    throw Error("原节点已移动、删除或改变，请重新核对");
  }
  if (!tree) {
    const extended = summary
      ? parent ||
        draft.parentId !== undefined ||
        draft.owner !== undefined ||
        draft.baseline !== undefined
      : !parent;
    if (extended || draft.kind !== undefined || draft.order !== undefined)
      throw Error("当前服务不支持多层特性，请先升级");
  }
  if (deleting) return removeNode(p, draft.id);
  if (!canMoveTo(index, current?.id ?? "", parent))
    throw Error("请选择有效的上级节点");
  const kind = nodeKind(draft).trim();
  if (!kind || kind.length > 20) throw Error("节点类型应为 1–20 个字符");
  const item = draft.kind === undefined ? draft : { ...draft, kind };
  if (current) {
    const target = current.task ?? current.feature!;
    for (const field of draftChanges(target, item))
      copyField(target, item, field);
    if (parent === original) return;
    if (!tree && current.task) {
      const tasks = taskList(p, current.parentId);
      tasks.splice(tasks.indexOf(current.task), 1);
      taskList(p, parent).push(current.task);
      return;
    }
  } else if ("tasks" in item) {
    const feature = { ...item, tasks: [] };
    if (parent) feature.parentId = parent;
    else delete feature.parentId;
    p.features.push(feature);
  } else {
    taskList(p, parent).push({ ...item });
  }
  if (tree) moveNode(p, draft.id, parent);
}
