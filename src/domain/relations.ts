import type {
  Feature,
  Task,
  Project,
  Predecessor,
  DependencyType,
} from "./plan.ts";
import { indexTree, type TreeNode } from "./tree.ts";
export const relationLabels = {
  FS: "完成后开始",
  SS: "开始后开始",
  FF: "完成后完成",
  SF: "开始后完成",
} as const;
export type Node = TreeNode & {
  project: Project;
  value: Task | Feature;
  path: string;
};
export type Rule = Predecessor & {
  type: DependencyType;
  source: Node;
  target: Node;
};
export function dependencyGraph(projects: Project[]) {
  const nodes = new Map<string, Node>();
  const outgoing = new Map<string, Rule[]>();
  const incoming = new Map<string, Rule[]>();
  // Every branch has an entry and exit. Inheritance flows down at entry,
  // aggregate dates flow up at exit. No Cartesian product between subtrees.
  const graph = new Map<string, string[]>();
  const degree = new Map<string, number>();
  const entry = (id: string) => "+" + id,
    exit = (id: string) => "-" + id;
  function connect(a: string, b: string) {
    const links = graph.get(a) ?? [];
    links.push(b);
    graph.set(a, links);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  const marks = new Map(
    projects.map((p) => [p, new Set(p.marks.map((x) => x.id))]),
  );
  for (const project of projects)
    for (const n of indexTree(project).rows) {
      if (nodes.has(n.id))
        throw Error("特性编号重复，请检查「" + n.name + "」");
      const value = n.task ?? n.feature!;
      const path =
        (nodes.get(n.parentId)?.path ?? project.name) + " / " + n.name;
      nodes.set(n.id, { ...n, project, value, path });
      connect(entry(n.id), exit(n.id));
      if (n.parentId) {
        connect(entry(n.parentId), entry(n.id));
        connect(exit(n.id), exit(n.parentId));
      }
    }
  function lineage(id: string) {
    const chain: Node[] = [];
    for (let n = nodes.get(id); n; n = nodes.get(n.parentId)) chain.push(n);
    return chain;
  }
  function relatives(a: string, b: string) {
    return (
      lineage(a).some((n) => n.id === b) || lineage(b).some((n) => n.id === a)
    );
  }
  for (const target of nodes.values()) {
    const v = target.value;
    if (
      v.milestoneId !== undefined &&
      !marks.get(target.project)!.has(v.milestoneId)
    )
      throw Error("「" + target.path + "」关联的里程碑不存在，请先解除关联");
    if (v.predecessors !== undefined && !Array.isArray(v.predecessors))
      throw Error("前置依赖格式无效");
    const seen = new Set<string>();
    for (const e of v.predecessors ?? []) {
      const source = nodes.get(e?.id);
      if (!source)
        throw Error(
          "「" + target.path + "」引用的前置项不存在，请先解除依赖再删除",
        );
      if (source === target)
        throw Error("前置依赖不能指向自身「" + target.name + "」");
      if (relatives(target.id, e.id))
        throw Error(
          "「" +
            target.name +
            "」与「" +
            source.name +
            "」是上下级，不能建立前置依赖",
        );
      if (seen.has(e.id))
        throw Error(
          "「" + target.name + "」的前置项「" + source.name + "」重复",
        );
      if (e.type !== undefined && !Object.hasOwn(relationLabels, e.type))
        throw Error("依赖类型须为 FS、SS、FF 或 SF");
      if (
        e.gate !== undefined &&
        (e.gate !== "release" || (e.type ?? "FS")[0] !== "F")
      )
        throw Error("开发准出仅适用于 FS 或 FF 依赖");
      if (!Number.isSafeInteger(e.lag) || e.lag < 0 || e.lag > 365)
        throw Error("前置间隔应为 0–365 个工作日的整数");
      seen.add(e.id);
      const rule = { ...e, type: e.type ?? "FS", source, target };
      const list = outgoing.get(e.id) ?? [];
      list.push(rule);
      outgoing.set(e.id, list);
      const prev = incoming.get(v.id) ?? [];
      prev.push(rule);
      incoming.set(v.id, prev);
      connect(exit(source.id), entry(target.id));
    }
  }
  const queue = [...nodes.keys()].map(entry).filter((id) => !degree.has(id));
  const order: Node[] = [];
  for (const id of queue) {
    if (id.startsWith("-")) order.push(nodes.get(id.slice(1))!);
    for (const to of graph.get(id) ?? []) {
      const n = degree.get(to)! - 1;
      degree.set(to, n);
      if (n === 0) queue.push(to);
    }
  }
  if (order.length !== nodes.size) {
    // Follow one remaining incoming edge until we find the actual loop.
    const from = new Map<string, string>();
    for (const [a, list] of graph)
      if (degree.get(a))
        for (const b of list) if (degree.get(b)) from.set(b, a);
    let cur = from.keys().next().value!;
    const chain = new Map<string, number>();
    while (!chain.has(cur)) {
      chain.set(cur, chain.size);
      cur = from.get(cur)!;
    }
    const cycle = [...[...chain.keys()].slice(chain.get(cur)), cur]
      .reverse()
      .map((x) => x.slice(1))
      .filter((x, i, a) => !i || a[i - 1] !== x);
    const names = cycle.slice(0, 7).map((id) => nodes.get(id)!.name);
    throw Error(
      "循环依赖：" +
        names.join(" → ") +
        (cycle.length > 7 ? " …" : "") +
        "。请调整前置项或上级节点",
    );
  }
  function successors(id: string | string[]) {
    const pending = Array.isArray(id) ? id.map(entry) : [entry(id)],
      visited = new Set(pending);
    for (const k of pending)
      for (const child of graph.get(k) ?? [])
        if (!visited.has(child)) {
          pending.push(child);
          visited.add(child);
        }
    return new Set(
      pending.filter((x) => x.startsWith("-")).map((x) => x.slice(1)),
    );
  }
  function rules(id: string) {
    return lineage(id).flatMap((n) => incoming.get(n.id) ?? []);
  }
  function milestones(id: string) {
    return lineage(id).flatMap((n) =>
      n.value.milestoneId
        ? n.project.marks.filter((m) => m.id === n.value.milestoneId)
        : [],
    );
  }
  return {
    nodes,
    order,
    lineage,
    relatives,
    successors,
    outgoing,
    incoming,
    rules,
    milestones,
  };
}
export type Graph = ReturnType<typeof dependencyGraph>;

// Preserve the actual parent when previewing a draft, including a pending move.
export function draftProjects(
  projects: Project[],
  project: Project,
  value: Feature | Task,
  parent?: string,
) {
  const tree = indexTree(project);
  const existing = tree.byId.get(value.id);
  const parentId = parent ?? existing?.parentId ?? "";
  const keep = (t: Task) => t.id !== value.id;
  const draft = {
    ...project,
    rootTasks: (project.rootTasks ?? []).filter(keep),
    features: project.features
      .filter((f) => f.id !== value.id)
      .map((f) => ({ ...f, tasks: f.tasks.filter(keep) })),
  };
  if ("tasks" in value)
    draft.features.push({
      ...value,
      parentId,
      tasks: existing?.feature?.tasks ?? value.tasks,
    });
  else if (!parentId) draft.rootTasks.push(value);
  else {
    const f = draft.features.find((x) => x.id === parentId);
    if (!f) throw Error("上级节点已移除，请重新选择");
    f.tasks.push(value);
  }
  return projects.map((q) => (q.id === project.id ? draft : q));
}
