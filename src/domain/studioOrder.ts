import type { Data, Project, StudioLayout, Task, Predecessor } from "./plan.ts";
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

function checkFixed(task: Task, item: Fixed, data: Data) {
  return (
    task.owner &&
    !task.mode &&
    !task.delivery &&
    !task.profile &&
    task.start === item.from &&
    task.rate === item.rate &&
    task.days === fixedStudioDays(item.from, item.to, item.rate, data.calendar)
  );
}

// Only adjacent members of the same original batch can stay together.
// Later entries replace earlier membership when a range is regrouped.
function regroup(tasks: Map<string, Task>, layout: StudioLayout) {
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
  return result;
}

/** Reconcile old plans and edits outside the studio without changing tree order. */
export function normalizeStudio(
  data: Data,
  project: Project,
  shared?: Graph,
): StudioLayout {
  const tasks = taskMap(project);
  const wanted = priority(project, tasks);
  // If neither tasks nor summaries have outgoing dependencies, external
  // prerequisites can all finish before this project's first ranked leaf.
  // A shared walk may delay those prerequisites just because of project order.
  const ordered = shared && orderedLeaves(shared, project);
  const order =
    shared &&
    ordered &&
    ((ordered.length === wanted.length &&
      ordered.every((id, i) => wanted[i] === id)) ||
      !shared.order.some(
        (n) => n.project.id === project.id && shared.outgoing.has(n.id),
      ))
      ? wanted
      : orderedLeaves(
          dependencyGraph(replace(data, project).projects, wanted),
          project,
        );
  const fixed = (project.studio?.fixed ?? []).filter((item) => {
    const task = tasks.get(item.id);
    try {
      return task && checkFixed(task, item, data);
    } catch {
      // A calendar change can leave the original period with no workdays.
      return false;
    }
  });
  return regroup(tasks, {
    order,
    fixed,
    batches: project.studio?.batches ?? [],
  });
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

function edit(data: Data, projectId: string) {
  const p = projectOf(data, projectId);
  const tasks = taskMap(p);
  const layout = normalizeStudio(data, p);
  const batch = (id: string) => layout.batches.find((g) => g.includes(id));
  const finish = (project = p) =>
    replace(data, { ...project, studio: regroup(tasks, layout) });
  return { p, tasks, layout, batch, finish };
}

/** Call after assignees and schedule status have been set on the draft. */
export function groupStudioTasks(
  data: Data,
  projectId: string,
  ids: readonly string[],
) {
  const { tasks, layout, finish } = edit(data, projectId);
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
  const { layout, batch, finish } = edit(data, projectId);
  const current = batch(id);
  checkMembers(intent, current);
  if (!current) throw Error("当前执行项不在批次中");
  if (mode === "detach") current.splice(current.indexOf(id), 1);
  else if (mode === "all") layout.batches.push(...current.map((i) => [i]));
  else layout.batches.push([id]);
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
  checkMembers(intent, a, b);
  if (!a || !b || a === b) throw Error("请选两个不同批次");
  const ranges = studioRanges(layout.order, [...a, ...b]);
  if (ranges.length !== 1) throw Error("只能合并相邻批次");
  const left = requireTask(tasks, id);
  const right = requireTask(tasks, nextId);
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

function sameMembers(expected: string[], actual?: string[]) {
  if (expected.length !== (actual?.length ?? 0)) return false;
  const ids = new Set(expected);
  return !actual || actual.every((id) => ids.has(id));
}

type StudioOrderIntent = ReturnType<typeof studioOrderIntent>;
function checkMembers(
  intent?: StudioOrderIntent,
  src?: string[],
  dest?: string[],
) {
  if (
    intent &&
    (typeof intent.after !== "boolean" ||
      !sameMembers(intent.source, src) ||
      !sameMembers(intent.destination, dest))
  )
    throw Error("批次成员已变化，请核对最新批次后重新选择");
}

/** Move a complete batch past another row, or reorder a single batch internally. */
export function moveStudioPriority(
  data: Data,
  projectId: string,
  id: string,
  targetId: string,
  intent?: StudioOrderIntent,
) {
  const { p, tasks, layout, batch, finish } = edit(data, projectId);
  requireTask(tasks, id);
  requireTask(tasks, targetId);
  if (id === targetId) return data;
  const src = batch(id);
  const dest = batch(targetId);
  checkMembers(intent, src, dest);
  const moving = src && src !== dest ? src : [id];
  const target = dest && dest !== src ? dest : [targetId];
  const from = layout.order.indexOf(moving[0]);
  layout.order.splice(from, moving.length);
  const to = layout.order.indexOf(target[0]);
  const after = intent?.after ?? from <= to;
  const insert = to + (after ? target.length : 0);
  if (insert === from) return data;
  layout.order.splice(insert, 0, ...moving);
  // edit() has already validated the entire dependency graph. Without an
  // incoming rule on a leaf or any ancestor, every local order is valid.
  if (
    !p.features.some((f) => f.predecessors?.length) &&
    ![...tasks.values()].some((t) => t.predecessors?.length)
  )
    return finish();
  const graph = dependencyGraph(data.projects, layout.order);
  const checked = orderedLeaves(graph, p);
  const conflict = layout.order.find((item, i) => checked[i] !== item);
  if (conflict)
    throw Error(
      "「" + studioTaskLabel(p, conflict) + "」的前置执行项必须排在它前面",
    );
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
