import {
  workdayCounter,
  type Data,
  type Project,
  type StudioLayout,
  type Task,
  type Predecessor,
} from "./plan.ts";
import { dependencyGraph, type Graph } from "./relations.ts";
import { fixedStudioDays } from "./studioCalendar.ts";
import { indexTree } from "./tree.ts";
import { pathLabeler } from "./names.ts";
import { pathOf } from "./treeActions.ts";

type Fixed = StudioLayout["fixed"][number];

export function studioLabels(tree: ReturnType<typeof indexTree>) {
  const entries = tree.rows.map(({ id, name }) => ({
    id,
    name,
    path: pathOf(tree, id),
  }));
  const label = pathLabeler(entries);
  const labels = new Map(entries.map((entry) => [entry.id, label(entry)]));
  return (id: string, compact = false) => {
    const row = labels.get(id);
    if (!row) return id;
    return compact && !row.repeated ? row.name : row.path;
  };
}

// Only errors need to resolve a single label. Successful simulations skip
// this extra tree walk; the board builds its full lookup once per preview.
export function studioTaskLabel(project: Project, id: string) {
  return studioLabels(indexTree(project))(id, true);
}

function projectOf(data: Data, id: string) {
  const p = data.projects.find((project) => project.id === id);
  if (!p) throw Error("项目已移除，请刷新计划");
  return p;
}

function replace(data: Data, p: Project): Data {
  return {
    ...data,
    projects: data.projects.map((old) => (old.id === p.id ? p : old)),
  };
}

function taskMap(p: Project) {
  const tasks = new Map<string, Task>();
  for (const node of indexTree(p).rows)
    if (node.task) tasks.set(node.id, node.task);
  return tasks;
}

function requireTask(tasks: Map<string, Task>, id: string) {
  const task = tasks.get(id);
  if (!task) throw Error("请选择本项目内的执行项");
  return task;
}

function priority(p: Project, tasks: Map<string, Task>) {
  // Restore the saved priority first. Newly created leaves retain tree order.
  const ids = new Set(p.studio?.order.filter((id) => tasks.has(id)));
  for (const id of tasks.keys()) ids.add(id);
  return [...ids];
}

/** Share the dependency walk when validating all projects in a group. */
export function studioGraph(data: Data) {
  return dependencyGraph(
    data.projects,
    data.projects.flatMap((p) => priority(p, taskMap(p))),
  );
}

function orderedLeaves(graph: Graph, p: Project) {
  return graph.order
    .filter((node) => node.task && node.project.id === p.id)
    .map((node) => node.id);
}

function checkFixed(
  task: Task,
  item: Fixed,
  data: Data,
  workdays?: ReturnType<typeof workdayCounter>,
) {
  return (
    task.owner &&
    !task.mode &&
    !task.delivery &&
    !task.profile &&
    task.start === item.from &&
    task.rate === item.rate &&
    task.days ===
      fixedStudioDays(item.from, item.to, item.rate, data.calendar, workdays)
  );
}

// Only adjacent members of the same original batch can stay together.
// Later entries replace earlier membership when a range is regrouped.
function regroup(
  tasks: Map<string, Task>,
  layout: StudioLayout,
  legacy = false,
) {
  const tags = new Map<string, string[]>();
  for (const group of layout.batches)
    for (const id of group) tags.set(id, group);
  const fixed = new Map(layout.fixed.map((item) => [item.id, item]));
  const result: StudioLayout = { order: layout.order, batches: [], fixed: [] };
  let previous: Task | undefined;
  for (const id of layout.order) {
    const task = requireTask(tasks, id);
    const marker = fixed.get(id);
    if (marker) result.fixed.push(marker);
    const tag = tags.get(id);
    if (marker || !tag || !task.owner || task.mode) {
      previous = undefined;
      continue;
    }
    if (
      !previous ||
      tags.get(previous.id) !== tag ||
      previous.owner !== task.owner ||
      !!previous.start !== !!task.start
    )
      result.batches.push([]);
    result.batches.at(-1)!.push(id);
    previous = task;
  }
  if (!legacy)
    result.batches = result.batches.filter((group) => group.length > 1);
  return result;
}

/** Reconcile old plans and edits outside the studio without changing tree order. */
export function normalizeStudio(
  data: Data,
  project: Project,
  shared?: Graph,
  legacy = false,
): StudioLayout {
  const tasks = taskMap(project);
  const wanted = priority(project, tasks);
  let order = wanted;
  if (!shared) {
    order = orderedLeaves(
      dependencyGraph(replace(data, project).projects, wanted),
      project,
    );
  } else {
    // Group priority can delay an external prerequisite behind another
    // project. Recheck differences with only this project's leaves ranked.
    const ordered = orderedLeaves(shared, project);
    if (
      (ordered.length !== wanted.length ||
        ordered.some((id, i) => wanted[i] !== id)) &&
      shared.order.some(
        (n) => n.project.id === project.id && shared.outgoing.has(n.id),
      )
    )
      order = shared.rankLeaves(wanted);
  }
  // Calendar edits can mutate the same object between normalization passes.
  const reservations = project.studio?.fixed ?? [];
  const workdays =
    reservations.length > 1 ? workdayCounter(data.calendar) : undefined;
  const fixed = reservations.filter((item) => {
    const task = tasks.get(item.id);
    try {
      return task && checkFixed(task, item, data, workdays);
    } catch {
      // A calendar change can leave the original period with no workdays.
      return false;
    }
  });
  return regroup(
    tasks,
    {
      order,
      fixed,
      batches: project.studio?.batches ?? [],
    },
    legacy,
  );
}

export function studioRanges(
  order: readonly string[],
  selected: readonly string[],
): string[][] {
  const ids = new Set(selected);
  const ranges: string[][] = [];
  let current: string[] | undefined;
  for (const id of order) {
    if (!ids.has(id)) current = undefined;
    else {
      if (!current) ranges.push((current = []));
      current.push(id);
    }
  }
  return ranges;
}

function edit(data: Data, projectId: string, prepared?: StudioLayout) {
  const p = projectOf(data, projectId);
  const tasks = taskMap(p);
  const layout = prepared
    ? { ...prepared, batches: prepared.batches.slice() }
    : normalizeStudio(data, p);
  const batch = (id: string) => layout.batches.find((g) => g.includes(id));
  const finish = (project = p) =>
    replace(data, { ...project, studio: regroup(tasks, layout) });
  return { p, tasks, layout, batch, finish };
}

/** Reuse a normalized draft layout only if priority, links and fixed tasks are unchanged. */
export function groupStudioTasks(
  data: Data,
  projectId: string,
  ids: readonly string[],
  prepared?: StudioLayout,
) {
  const { tasks, layout, finish } = edit(
    data,
    projectId,
    prepared && prepared === projectOf(data, projectId).studio
      ? prepared
      : undefined,
  );
  if (!ids.length) throw Error("请先选择执行项");
  const fixed = new Set(layout.fixed.map((item) => item.id));
  for (const id of ids) {
    const task = requireTask(tasks, id);
    if (fixed.has(id)) throw Error("固定投入独立于批次，请先取消固定投入");
    if (task.mode || !task.owner) throw Error("请选择已分人的工时任务");
  }
  layout.batches.push(...studioRanges(layout.order, ids));
  return finish();
}

export function splitStudioBatch(
  data: Data,
  projectId: string,
  id: string,
  mode: "one" | "all" | "detach" = "one",
  intent?: StudioOrderIntent,
) {
  const { tasks, layout, batch, finish } = edit(data, projectId);
  const current = batch(id);
  checkMembers(intent, id, current);
  if (!current) {
    // A legacy draft could detach a one-item batch after assignment.
    // Its result is already present only for the same independent task.
    const task = requireTask(tasks, id);
    if (
      intent?.source.length === 1 &&
      task.owner &&
      !task.mode &&
      !layout.fixed.some((f) => f.id === id)
    )
      return data;
    throw Error("当前执行项不在批次中");
  }
  // A gap splits both sides automatically. A lone remainder is independent.
  if (mode === "all") layout.batches.splice(layout.batches.indexOf(current), 1);
  else current.splice(current.indexOf(id), 1);
  return finish();
}

export function mergeStudioBatches(
  data: Data,
  projectId: string,
  id: string,
  nextId: string,
  intent?: StudioOrderIntent,
) {
  const { tasks, layout, batch, finish } = edit(data, projectId);
  const a = batch(id);
  const b = batch(nextId);
  checkMembers(intent, id, a, nextId, b);
  if (id === nextId || (a && a === b)) throw Error("请选择不同的任务或分组");
  const left = requireTask(tasks, id);
  const right = requireTask(tasks, nextId);
  if (
    !left.owner ||
    !right.owner ||
    left.mode ||
    right.mode ||
    layout.fixed.some((f) => f.id === id || f.id === nextId)
  )
    throw Error("请先选择已分配负责人且没有固定投入的任务");
  const ranges = studioRanges(layout.order, [
    ...(a ?? [id]),
    ...(b ?? [nextId]),
  ]);
  if (ranges.length !== 1) throw Error("只能合并相邻批次");
  if (left.owner !== right.owner) throw Error("请先统一两个批次的负责人");
  if (!!left.start !== !!right.start)
    throw Error("已排期和未排期的任务不能合并成一批");
  layout.batches.push(ranges[0]);
  return finish();
}

export function markStudioFixed(
  data: Data,
  projectId: string,
  id: string,
  setting: Omit<Fixed, "id"> | null,
) {
  const { tasks, layout, finish } = edit(data, projectId);
  const task = requireTask(tasks, id);
  layout.fixed = layout.fixed.filter((f) => f.id !== id);
  if (setting) {
    const fixed = { ...setting, id };
    if (!checkFixed(task, fixed, data))
      throw Error("固定投入与执行项的日期、工作量或投入率不一致");
    layout.fixed.push(fixed);
  }
  return finish();
}

// Resolve the drop side once. Peers may have moved these rows before replay.
export function studioOrderIntent(
  layout: StudioLayout,
  id: string,
  target?: string,
) {
  const members = (key: string) =>
    layout.batches.find((group) => group.includes(key)) ?? [];
  return {
    after: !!target && layout.order.indexOf(id) < layout.order.indexOf(target),
    source: members(id),
    destination: target ? members(target) : [],
  };
}

function sameMembers(expected: string[], id?: string, actual?: string[]) {
  if (!Array.isArray(expected)) return false;
  // Pre-existing drafts can name a standalone task as a one-item batch.
  if (!actual)
    return (
      expected.length === 0 ||
      (!!id && expected.length === 1 && expected[0] === id)
    );
  if (expected.length !== actual.length) return false;
  const ids = new Set(expected);
  return actual.every((member) => ids.has(member));
}

type StudioOrderIntent = ReturnType<typeof studioOrderIntent>;
function checkMembers(
  intent: StudioOrderIntent | undefined,
  id: string,
  src?: string[],
  target?: string,
  dest?: string[],
) {
  if (
    intent &&
    (typeof intent.after !== "boolean" ||
      !sameMembers(intent.source, id, src) ||
      !sameMembers(intent.destination, target, dest))
  )
    throw Error("批次成员已变化，请核对最新批次后重新选择");
}

// Project a validated drag onto an order without editing tasks or bookings.
// Membership is fixed by the intent, but a peer may have reordered the block.
export function priorityShift(
  order: string[],
  id: string,
  targetId: string,
  { source, destination, after }: StudioOrderIntent,
) {
  const internal = source.includes(targetId);
  function start(key: string, group: string[]) {
    if (internal || group.length < 2) return order.indexOf(key);
    const members = new Set(group);
    return order.findIndex((row) => members.has(row));
  }
  const from = start(id, source);
  const to = start(targetId, destination);
  const count = internal ? 1 : source.length || 1;
  const width = internal ? 1 : destination.length || 1;
  const insert = to - (from < to ? count : 0) + (after ? width : 0);
  if (from === insert) return;
  const next = order.slice();
  const moving = next.splice(from, count);
  next.splice(insert, 0, ...moving);
  return { order: next, moving, from, insert };
}

/** Move a complete batch past another row, or reorder a single batch internally. */
export function moveStudioPriority(
  data: Data,
  projectId: string,
  id: string,
  targetId: string,
  intent?: StudioOrderIntent,
  prepared?: StudioLayout,
  dependents?: (ids: string[]) => Set<string>,
) {
  const { p, tasks, layout, batch, finish } = edit(data, projectId, prepared);
  requireTask(tasks, id);
  requireTask(tasks, targetId);
  if (id === targetId) return data;
  if (intent) checkMembers(intent, id, batch(id), targetId, batch(targetId));
  const shift = priorityShift(
    layout.order,
    id,
    targetId,
    intent ?? studioOrderIntent(layout, id, targetId),
  );
  if (!shift) return data;
  // The normalized order was valid before removing the block. Only the
  // two blocks passing each other can now violate a dependency. Follow the
  // full graph through summaries and external projects in either direction.
  if (
    p.features.some((f) => f.predecessors?.length) ||
    [...tasks.values()].some((t) => t.predecessors?.length)
  ) {
    const { moving, from, insert } = shift;
    const crossed =
      from < insert
        ? shift.order.slice(from, insert)
        : layout.order.slice(insert, from);
    const delayed = from < insert ? moving : crossed;
    const advanced = from < insert ? crossed : moving;
    const successors = dependents ?? dependencyGraph(data.projects).successors;
    const downstream = successors(delayed);
    const conflict = advanced.find((item) => downstream.has(item));
    if (conflict)
      throw Error(
        "「" + studioTaskLabel(p, conflict) + "」的前置执行项必须排在它前面",
      );
  }
  layout.order = shift.order;
  return finish();
}

function withTask(p: Project, task: Task) {
  const swap = (items: Task[]) =>
    items.map((t) => (t.id === task.id ? task : t));
  return {
    ...p,
    features: p.features.map((f) =>
      f.tasks.some((t) => t.id === task.id)
        ? { ...f, tasks: swap(f.tasks) }
        : f,
    ),
    ...(p.rootTasks ? { rootTasks: swap(p.rootTasks) } : {}),
  };
}

/** A preview is immutable. Apply the returned plan only after confirming a re-order. */
export function linkStudioTasks(
  data: Data,
  projectId: string,
  fromId: string,
  toId: string,
) {
  const { p, tasks, layout, batch, finish } = edit(data, projectId);
  requireTask(tasks, fromId);
  const task = requireTask(tasks, toId);
  const next = withTask(p, {
    ...task,
    predecessors: [
      ...(task.predecessors ?? []),
      { id: fromId, lag: 0, type: "FS" },
    ],
  });
  // Validate the full task graph before considering batch boundaries. A
  // dependency cycle and a request to interleave two batches are distinct.
  const graph = dependencyGraph(replace(data, next).projects);
  const index = new Map(layout.order.map((id, i) => [id, i]));
  if (index.get(fromId)! < index.get(toId)!) return finish(next);
  const source = batch(fromId);
  const internal = source && source === batch(toId);
  const end = index.get((!internal && source?.at(-1)) || fromId)!;
  const members = new Map<string, string[]>();
  if (!internal)
    for (const group of layout.batches)
      for (const id of group) members.set(id, group);
  // Defer only the successor and affected rows up to the predecessor. A
  // newly included batch member can introduce additional successors.
  const deferred = new Set<string>();
  const pending = [toId];
  while (pending.length) {
    const successors = graph.successors(pending.splice(0));
    for (const id of successors) {
      if ((index.get(id) ?? Infinity) > end || deferred.has(id)) continue;
      for (const member of members.get(id) ?? [id]) {
        if (member === fromId)
          throw Error("这条依赖会穿插两个批次，请先拆分相关批次");
        deferred.add(member);
        if (!successors.has(member)) pending.push(member);
      }
    }
  }
  const prefix = layout.order.slice(0, end + 1);
  layout.order.splice(
    0,
    prefix.length,
    ...prefix.filter((id) => !deferred.has(id)),
    ...prefix.filter((id) => deferred.has(id)),
  );
  return finish(next);
}

export function unlinkStudioTasks(
  data: Data,
  projectId: string,
  fromId: string,
  toId: string,
  expected?: Predecessor,
) {
  const { p, tasks, finish } = edit(data, projectId);
  const task = requireTask(tasks, toId);
  requireTask(tasks, fromId);
  const edge = task.predecessors?.find((e) => e.id === fromId);
  if (!edge || !task.predecessors)
    throw Error("只能解除直接依赖，继承的依赖请在上级节点调整");
  if (
    expected &&
    (edge.id !== expected.id ||
      (edge.type ?? "FS") !== (expected.type ?? "FS") ||
      edge.lag !== expected.lag ||
      edge.gate !== expected.gate)
  )
    throw Error(
      "「" +
        studioTaskLabel(p, task.id) +
        "」的前置依赖已更改，请核对最新关系后再解除",
    );
  const predecessors = task.predecessors.filter((edge) => edge.id !== fromId);
  const next: Task = { ...task, predecessors };
  if (!predecessors.length) delete next.predecessors;
  return finish(withTask(p, next));
}
