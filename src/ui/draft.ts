import {
  duration,
  schedule,
  trimProfile,
  type Calendar,
  type Feature,
  type Project,
  type Task,
} from "../domain/plan.ts";
import {
  changesReleasedDevelopment,
  frozenTask,
  lockedInputsChanged,
} from "../domain/protection.ts";
import {
  canMoveTo,
  indexTree,
  moveNode,
  removeNode,
  taskList,
} from "../domain/tree.ts";

export type Draft = Task | Feature;

function conflictsWithLock(
  latest: Draft,
  local: Draft,
  invalidSchedule: boolean,
) {
  return (
    !("tasks" in latest) &&
    !("tasks" in local) &&
    !!latest.locked &&
    (invalidSchedule || lockedInputsChanged(latest, local))
  );
}

export function scheduleChoice<T extends Draft>(
  latest: T,
  local: T,
  invalidSchedule: boolean,
  freeze?: { until: string; calendar: Calendar },
): { keep?: T; notice?: string } {
  const choice = planningInputs(latest, local, invalidSchedule);
  const candidate = choice.keep;
  if (!freeze || !candidate || "tasks" in candidate || "tasks" in latest)
    return choice;
  const { until, calendar } = freeze;
  const saved = taskToSave(
    candidate,
    latest,
    schedule(candidate, calendar).start,
  );
  if (
    frozenTask(latest, calendar, until) !== frozenTask(saved, calendar, until)
  )
    return {
      notice:
        "项目已冻结至 " +
        until +
        "（含）。本地排期会更改冻结期内的投入或日期。可调整排期或采用最新值，保留名称等其他修改。",
    };
  return choice;
}

// A choice of planning inputs must never implicitly undo a delivery transition.
function planningInputs<T extends Draft>(
  latest: T,
  local: T,
  invalidSchedule: boolean,
): { keep?: T; notice?: string } {
  if ("tasks" in latest || "tasks" in local) return { keep: local };
  if (conflictsWithLock(latest, local, invalidSchedule))
    return {
      notice:
        "另一端已锁定排期。可先复制本地输入。采用最新排期将舍弃本地排期修改，保留名称和描述等其他修改。",
    };
  if (changesReleasedDevelopment(latest, local))
    return {
      notice:
        "另一端已确认开发准出，开始日期、开发工作量、默认日投入和开发曲线已锁定。可采用最新排期并保留名称等修改。如需调整开发排期，请先单独撤回准出。",
    };
  const saved = latest.delivery,
    d = local.delivery;
  if (!d) return { keep: local };
  if (!saved && latest.actual)
    return {
      notice:
        "最新计划为已完成的单阶段交付。可采用最新排期并保留名称等修改。如需改为双阶段交付，请先撤回完成。",
    };
  if (!saved?.actual && !d.actual) return { keep: local };
  if (invalidSchedule && (saved?.actual || latest.actual))
    return {
      notice: "开发已准出。请先修正无效输入，或采用最新排期并保留名称等修改。",
    };
  // If a release was withdrawn and the task subsequently became single
  // stage, rebuild only the local configuration. There are no saved gates.
  const delivery: NonNullable<Task["delivery"]> = {
    ...saved,
    repair: d.repair,
    testDays: d.testDays,
    unit: d.unit,
    strategy: d.strategy,
  };
  if (d.profile) delivery.profile = d.profile;
  else delete delivery.profile;
  const keep = { ...local, delivery, actual: latest.actual };
  if (!latest.actual) delete keep.actual;
  return {
    keep,
    notice: !saved
      ? "最新计划已改为单阶段交付。保留本地设置将恢复双阶段排期，开发仍未准出，原人力释放记录不会恢复。"
      : "保留本地排期设置时，将沿用最新的准出、交付状态和人力释放记录。",
  };
}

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
    // The server trims these labels on save. Keep Markdown whitespace exact.
    if (field === "name") return before.name.trim() !== after.name.trim();
    if (field === "kind")
      return nodeKind(before).trim() !== nodeKind(after).trim();
    if (field === "role")
      return (
        ((before as Task).role ?? "").trim() !==
        ((after as Task).role ?? "").trim()
      );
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
  invalidSchedule = false,
  submitted: readonly Field[] = [],
) {
  const changed = new Set(draftChanges(base, latest, phaseIds));
  const different = new Set(draftChanges(local, latest, phaseIds));
  const edited = new Set(draftChanges(base, local, phaseIds));
  // A → B → A is an explicit edit if any unconfirmed attempt sent B.
  // Compare against the real remote base, never assume B was committed by us.
  for (const field of submitted) edited.add(field);
  // A paste can be invalid from the first character, leaving the numeric
  // preview identical to the base or even to the incoming schedule.
  if (invalidSchedule) {
    edited.add("schedule");
    different.add("schedule");
  }
  // A lock disables inputs and native validation. Keep the title editable and
  // require an explicit choice before discarding the protected local changes.
  if (
    edited.has("schedule") &&
    conflictsWithLock(latest, local, invalidSchedule)
  )
    changed.add("schedule");
  const conflicts: Field[] = [];
  // The editor never owns child lists or sibling order. Start from the latest snapshot.
  let draft = latest;
  for (const field of edited) {
    if (!different.has(field)) continue;
    if (changed.has(field) || pending.includes(field)) conflicts.push(field);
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
