import {
  add,
  schedule,
  validDate,
  usesCalendarDays,
  work,
  workingDays,
  type Calendar,
  type Feature,
  type Project,
  type Task,
} from "./plan.ts";
export { hasTreeData } from "./plan.ts";

export const MAX_DEPTH = 32;

export type TreeNode = {
  id: string;
  name: string;
  parentId: string;
  kind: string;
  depth: number;
  children: TreeNode[];
  leaves: Task[];
  task?: Task;
  feature?: Feature;
};

function record(node: TreeNode) {
  return node.task ?? node.feature!;
}

export function indexTree(p: Project) {
  const roots: TreeNode[] = [];
  const rows: TreeNode[] = [];
  const byId = new Map<string, TreeNode>();

  function add(source: Feature | Task, parentId: string) {
    if (!source.id || source.id === p.id || byId.has(source.id))
      throw Error("节点编号为空或重复");
    const summary = "tasks" in source;
    byId.set(source.id, {
      id: source.id,
      name: source.name,
      parentId,
      kind: source.kind || (summary ? "L2" : "L3"),
      depth: 0,
      children: [],
      leaves: [],
      ...(summary ? { feature: source } : { task: source }),
    });
  }
  for (const f of p.features) {
    add(f, f.parentId ?? "");
    for (const t of f.tasks) add(t, f.id);
  }
  for (const t of p.rootTasks ?? []) add(t, "");

  for (const node of byId.values()) {
    if (!node.parentId) roots.push(node);
    else {
      const parent = byId.get(node.parentId);
      if (!parent?.feature) throw Error("父节点必须是本项目的汇总节点");
      parent.children.push(node);
    }
  }

  // Stable sort keeps legacy array order for siblings without explicit positions.
  function visit(siblings: TreeNode[], depth: number) {
    if (siblings.length && depth >= MAX_DEPTH)
      throw Error("特性树最多支持 32 层");
    const position = (node: TreeNode) => record(node).order ?? Infinity;
    siblings.sort((a, b) => position(a) - position(b));
    for (const node of siblings) {
      node.depth = depth;
      rows.push(node);
      visit(node.children, depth + 1);
      node.leaves = node.task
        ? [node.task]
        : node.children.flatMap((c) => c.leaves);
    }
  }
  visit(roots, 0);
  // Every node has exactly one parent or is a root. Only cycles are unreachable.
  if (rows.length !== byId.size) throw Error("特性树存在循环引用");
  return { roots, byId, rows };
}

type Tree = ReturnType<typeof indexTree>;

// A tree node and the work it holds have different lifetimes. A split
// creates a new identity, merging a child keeps its identity, and moving
// only changes the display tree. Old records may contain direct links only.
export function workLineage(tree: Tree, node: TreeNode): string[] {
  const value = record(node);
  if (value.lineage) return value.lineage;
  const path = new Set<string>();
  if (node.task?.mergedFrom) path.add(node.task.mergedFrom);
  path.add(node.id);
  let parent = value.splitFrom;
  while (parent && !path.has(parent)) {
    const origin = tree.byId.get(parent);
    if (origin?.feature?.lineage) {
      for (const id of origin.feature.lineage) path.add(id);
      break;
    }
    path.add(parent);
    parent = origin?.feature?.splitFrom;
  }
  return [...path];
}

// Before retiring an intermediate ID, freeze any legacy links that still
// rely on it. Existing snapshots and unrelated records remain untouched.
export function preserveOrigins(tree: Tree, removed: Set<string>) {
  for (const n of tree.rows) {
    const value = record(n);
    if (removed.has(n.id) || value.lineage || !value.splitFrom) continue;
    const path = workLineage(tree, n);
    if (path.some((id) => removed.has(id))) value.lineage = path;
  }
}

function getNode(tree: Tree, id: string) {
  const node = tree.byId.get(id);
  if (!node) throw Error("找不到本项目中的节点");
  return node;
}

function siblings(tree: Tree, parentId: string) {
  return parentId ? getNode(tree, parentId).children : tree.roots;
}

export function taskList(p: Project, parentId: string): Task[] {
  if (!parentId) return (p.rootTasks ??= []);
  const parent = p.features.find((f) => f.id === parentId);
  if (!parent) throw Error("找不到本项目中的汇总节点");
  return parent.tasks;
}

export function canMoveTo(tree: Tree, id: string, parentId: string) {
  if (id === "") {
    if (!parentId) return true;
    const parent = tree.byId.get(parentId);
    return !!parent?.feature && parent.depth + 1 < MAX_DEPTH;
  }
  const node = tree.byId.get(id);
  if (!node) return false;
  if (!parentId) return true;
  const parent = tree.byId.get(parentId);
  if (!parent?.feature) return false;
  let ancestor: TreeNode | undefined = parent;
  while (ancestor) {
    if (ancestor === node) return false;
    ancestor = tree.byId.get(ancestor.parentId);
  }
  return fits(node, parent.depth + 1);
}

export function fits(n: TreeNode, depth: number): boolean {
  return depth < MAX_DEPTH && n.children.every((c) => fits(c, depth + 1));
}

function detach(p: Project, node: TreeNode) {
  const tasks = taskList(p, node.parentId);
  tasks.splice(tasks.indexOf(node.task!), 1);
}

export function moveNode(
  p: Project,
  id: string,
  parentId: string,
  beforeId?: string,
) {
  const tree = indexTree(p);
  const node = getNode(tree, id);
  if (!canMoveTo(tree, id, parentId))
    throw Error("请选择本项目内的汇总节点或项目根，不能循环或超过 32 层");
  const target = siblings(tree, parentId).filter((n) => n !== node);
  const position =
    beforeId === undefined
      ? target.length
      : target.findIndex((n) => n.id === beforeId);
  if (position < 0) throw Error("排序位置必须是目标下的其他同级节点");
  target.splice(position, 0, node);
  if (node.parentId !== parentId) {
    if (node.task) {
      detach(p, node);
      taskList(p, parentId).push(node.task);
    } else if (parentId) node.feature!.parentId = parentId;
    else delete node.feature!.parentId;
  }
  target.forEach((entry, order) => {
    record(entry).order = order;
  });
}

export function splitNode(p: Project, id: string, newId: string): Feature {
  const tree = indexTree(p);
  const node = getNode(tree, id);
  if (!node.task) throw Error("只有叶子任务可以拆分");
  if (
    !newId ||
    newId === p.id ||
    tree.byId.has(newId) ||
    p.overheads?.some((i) => i.id === newId)
  )
    throw Error("子任务编号为空或重复");
  if (node.depth + 1 >= MAX_DEPTH) throw Error("特性树最多支持 32 层");

  const { task, parentId } = node;
  const parent = tree.byId.get(parentId)?.feature;
  // Switching storage arrays must not move an unordered task ahead of siblings.
  siblings(tree, parentId).forEach((entry, order) => {
    record(entry).order = order;
  });
  const { predecessors, milestoneId, phaseDeadline, splitFrom, ...workItem } =
    task;
  const lineage = workLineage(tree, node);
  const feature: Feature = {
    lineage,
    ...(splitFrom ? { splitFrom } : {}),
    ...(predecessors ? { predecessors } : {}),
    ...(milestoneId ? { milestoneId } : {}),
    ...(phaseDeadline ? { phaseDeadline } : {}),
    id,
    name: task.name,
    kind: node.kind,
    order: task.order,
    color: parent?.color ?? 0,
    owner: task.owner,
    ...(parentId ? { parentId } : {}),
    ...(task.description !== undefined
      ? { description: task.description }
      : {}),
    ...(task.baseline ? { baseline: task.baseline } : {}),
    tasks: [
      {
        ...workItem,
        lineage: [newId, ...lineage],
        splitFrom: id,
        id: newId,
        kind: "子任务",
        order: 0,
      },
    ],
  };
  delete feature.tasks[0].mergedFrom;
  detach(p, node);
  p.features.push(feature);

  return feature;
}

export function removeNode(p: Project, id: string) {
  const tree = indexTree(p);
  const node = getNode(tree, id);
  const removed = new Set<string>();
  function collect(n: TreeNode) {
    removed.add(n.id);
    n.children.forEach(collect);
  }
  collect(node);
  for (const entry of tree.byId.values())
    if (
      !removed.has(entry.id) &&
      record(entry).predecessors?.some((edge) => removed.has(edge.id))
    )
      throw Error("请先解除「" + entry.name + "」的前置依赖");
  preserveOrigins(tree, removed);
  if (node.task) {
    detach(p, node);
    return;
  }
  p.features = p.features.filter((f) => !removed.has(f.id));
}

// Validate every new finish before committing any start date to the draft.
export function shiftSubtree(
  p: Project,
  id: string,
  days: number,
  calendar: Calendar,
): number {
  if (!Number.isSafeInteger(days)) throw Error("请输入整数工作日");
  const leaves = getNode(indexTree(p), id).leaves;
  if (!days) return 0;
  const fixed = new Set(p.studio?.fixed.map((f) => f.id));
  const changes = new Map<Task, string>();
  const starts = new Map<string, string>();
  for (const task of leaves) {
    if (
      !task.start ||
      task.mode === "unknown" ||
      task.actual ||
      task.delivery?.actual ||
      task.locked ||
      fixed.has(task.id)
    )
      continue;
    const calendarStart = usesCalendarDays(task);
    const key = (calendarStart ? "calendar:" : "work:") + task.start;
    let start = starts.get(key);
    if (!start) {
      // A natural-date event can start on a weekend. Work starts on or
      // after the anchor, even when moving backwards.
      let day = calendarStart
        ? task.start
        : workingDays(task.start, calendar).next().value;
      if (!day) throw Error("找不到有效的开始工作日");
      for (let left = Math.abs(days); left > 0; ) {
        day = add(day, Math.sign(days));
        if (!validDate(day)) throw Error("开始日超出 2000–2099 年范围");
        if (work(day, calendar)) left--;
      }
      start = day;
      starts.set(key, start);
    }
    if (!schedule({ ...task, start }, calendar).end)
      throw Error("平移后无法在 2099 年底前排完：" + task.name);
    changes.set(task, start);
  }
  for (const [task, start] of changes) task.start = start;
  return changes.size;
}
