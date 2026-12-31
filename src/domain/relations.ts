import { phaseDeadlineDate, type Calendar } from "./calendar.ts";
import type {
  Feature,
  Task,
  Project,
  Predecessor,
  DependencyType,
} from "./plan.ts";
import { phaseRanges } from "./overhead.ts";
import { indexTree, type TreeNode } from "./tree.ts";
import { pathLabeler, phaseNames } from "./names.ts";
// A round trip through unlink/link may reorder both the property and
// the predecessors. Neither affects the constraints or the saved work.
function relation(edge: Predecessor) {
  return [edge.id, edge.type ?? "FS", edge.lag, edge.gate];
}
export function dependencySignature(edges?: Predecessor[]) {
  return edges?.length
    ? edges
        .map((e) => JSON.stringify(relation(e)))
        .sort()
        .join("\n")
    : undefined;
}
export const relationLabels = {
  FS: "完成后开始",
  SS: "开始后开始",
  FF: "完成后完成",
  SF: "开始后完成",
} as const;
export type Node = TreeNode & {
  project: Project;
  value: Task | Feature;
  phase?: never;
  path: string;
};
export type PhaseSource = Omit<Node, "value" | "phase"> & {
  phase: { from: string; to: string };
};
export type Source = Node | PhaseSource;
export type Rule = Predecessor & {
  type: DependencyType;
  source: Source;
  target: Node;
};
export function dependencyGraph(
  projects: Project[],
  priority?: readonly string[],
) {
  const nodes = new Map<string, Node>();
  let phases: ReturnType<typeof phaseNames> | undefined;
  const cutoffs = new Map<
    string,
    {
      id: string;
      name: string;
      path: string;
      source: PhaseSource;
      target: Node;
      advance: number;
    }
  >();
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
    projects.map((p) => [p, new Map(p.marks.map((m) => [m.id, m]))]),
  );
  // A phase supplies fixed dates. It has no exit, scheduled work or incoming rules.
  const sources = new Map<string, Source>();
  for (const project of projects) {
    for (const { id, name, from, to } of phaseRanges(project)) {
      if (sources.has(id))
        throw Error("项目阶段编号重复，请检查「" + name + "」");
      sources.set(id, {
        id,
        name,
        project,
        phase: { from, to },
        kind: "项目阶段",
        path: project.name + " / 项目阶段 / " + name,
        parentId: "",
        depth: 0,
        leaves: [],
        children: [],
      });
    }
    for (const n of indexTree(project).rows) {
      if (sources.has(n.id))
        throw Error("特性编号重复，请检查「" + n.name + "」");
      const value = n.task ?? n.feature!;
      const path =
        (nodes.get(n.parentId)?.path ?? project.name) + " / " + n.name;
      const node = { ...n, project, value, path };
      nodes.set(n.id, node);
      sources.set(n.id, node);
      connect(entry(n.id), exit(n.id));
      if (n.parentId) {
        connect(entry(n.parentId), entry(n.id));
        connect(exit(n.id), exit(n.parentId));
      }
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
    if (v.phaseDeadline !== undefined) {
      const cutoff = v.phaseDeadline;
      const source = sources.get(cutoff?.id);
      if (!source?.phase)
        throw Error(
          "「" + target.path + "」的阶段截止引用无效，请先解除关联再删除阶段",
        );
      if (
        !Number.isSafeInteger(cutoff.advance) ||
        cutoff.advance < 0 ||
        cutoff.advance > 365
      )
        throw Error("阶段截止须提前 0–365 个工作日");
      cutoffs.set(target.id, {
        id: source.id,
        name: source.name,
        path: (phases ??= phaseNames(projects)).get(source.id)!.path,
        source,
        target,
        advance: cutoff.advance,
      });
    }
    if (
      v.milestoneId !== undefined &&
      !marks.get(target.project)!.has(v.milestoneId)
    )
      throw Error("「" + target.path + "」关联的里程碑不存在，请先解除关联");
    if (v.predecessors !== undefined && !Array.isArray(v.predecessors))
      throw Error("前置依赖格式无效");
    const seen = new Set<string>();
    for (const e of v.predecessors ?? []) {
      const source = sources.get(e?.id);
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
      if (source.phase && e.gate !== undefined)
        throw Error("项目阶段没有开发准出，请选择阶段开始或结束");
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
      connect(
        source.phase ? entry(source.id) : exit(source.id),
        entry(target.id),
      );
    }
  }
  // Always propagate fixed dates and summary nodes first. After each chosen
  // leaf, newly unblocked leaves compete by the user's original priority.
  function topologicalOrder(
    queue: string[],
    pending: Map<string, number>,
    ranking?: readonly string[],
  ) {
    const order: Node[] = [];
    const ranked = ranking && new Map(ranking.map((id, i) => [exit(id), i]));
    const ready = new Uint8Array(ranking?.length ?? 0);
    // The full walk starts with entries. A projected walk starts with
    // ranked exits, so even the first choice must respect priority.
    if (ranked && !queue.length)
      for (const [key, rank] of ranked)
        if (pending.get(key) === 0) ready[rank] = 1;
    let cursor = 0;
    while (true) {
      let id: string;
      if (cursor < queue.length) id = queue[cursor++];
      else {
        const next = ready.indexOf(1);
        if (next < 0) break;
        ready[next] = 0;
        id = exit(ranking![next]);
      }
      if (id.startsWith("-")) order.push(nodes.get(id.slice(1))!);
      for (const to of graph.get(id) ?? []) {
        const n = pending.get(to)! - 1;
        pending.set(to, n);
        if (n !== 0) continue;
        const rank = ranked?.get(to);
        if (rank === undefined) queue.push(to);
        else ready[rank] = 1;
      }
    }
    return order;
  }
  const queue = [...sources.keys()].map(entry).filter((id) => !degree.has(id));
  const order = topologicalOrder(queue, degree, priority);
  // In the validated DAG, all events unreachable from a ranked exit
  // finish before the first ranked leaf is chosen. Count only edges in
  // the reachable subgraph, including paths that leave and re-enter the
  // project through other tasks or summaries. Map iteration visits new keys.
  function rankLeaves(ids: readonly string[]) {
    const pending = new Map<string, number>();
    for (const id of ids) pending.set(exit(id), 0);
    for (const id of pending.keys())
      for (const to of graph.get(id) ?? [])
        pending.set(to, (pending.get(to) ?? 0) + 1);
    const selected = new Set(ids);
    return topologicalOrder([], pending, ids)
      .filter((node) => selected.has(node.id))
      .map((node) => node.id);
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
    // Count distinct nodes in the graph, not occurrences in the closed
    // loop: its first and last labels refer to the same node.
    const label = pathLabeler([...nodes.values()]);
    const names = cycle.slice(0, 7).map((id) => {
      const row = label(nodes.get(id)!);
      return row.repeated ? row.path : row.name;
    });
    throw Error(
      "循环依赖：" +
        names.join(" → ") +
        (cycle.length > 7 ? " …" : "") +
        "。请调整前置项或上级节点",
    );
  }
  function successors(
    id: string | string[],
    changes?: ReadonlyMap<string, ReadonlyMap<string, boolean>>,
  ) {
    const pending = Array.isArray(id) ? id.map(entry) : [entry(id)],
      visited = new Set(pending);
    function visit(child: string) {
      if (visited.has(child)) return;
      pending.push(child);
      visited.add(child);
    }
    for (const k of pending) {
      // A dependency goes from exit to entry. Removing one must never
      // remove the structural exit-to-exit link to a summary.
      const edits = changes && k.startsWith("-") && changes.get(k.slice(1));
      for (const child of graph.get(k) ?? []) {
        if (
          edits &&
          child.startsWith("+") &&
          edits.get(child.slice(1)) === false
        )
          continue;
        visit(child);
      }
      if (edits)
        for (const [target, active] of edits) if (active) visit(entry(target));
    }
    return new Set(
      pending.filter((x) => x.startsWith("-")).map((x) => x.slice(1)),
    );
  }
  function rules(id: string) {
    return lineage(id).flatMap((n) => incoming.get(n.id) ?? []);
  }
  function milestones(id: string) {
    // Bindings remain visible in lineage. Each project index returns one
    // object per ID, so a repeated binding imposes only one delivery target.
    const result: Project["marks"] = [];
    for (const n of lineage(id)) {
      const key = n.value.milestoneId;
      if (!key) continue;
      const mark = marks.get(n.project)!.get(key);
      if (mark && !result.includes(mark)) result.push(mark);
    }
    return result;
  }
  // An upper bound must not become a predecessor: it cannot delay a
  // successor, and the same stage may also supply a start constraint.
  // A single report can check thousands of descendants of the same
  // summary. Share its calendar calculation only inside this graph.
  const calculated = new WeakMap<Calendar, Map<string, string>>();
  function deadlines(id: string, calendar: Calendar) {
    if (!cutoffs.size) return [];
    return lineage(id)
      .flatMap((n) => {
        const cutoff = cutoffs.get(n.id);
        if (!cutoff) return [];
        let dates = calculated.get(calendar);
        if (!dates) calculated.set(calendar, (dates = new Map()));
        const date =
          dates.get(n.id) ??
          phaseDeadlineDate(cutoff.source.phase.to, cutoff.advance, calendar);
        dates.set(n.id, date);
        if (!date)
          throw Error(
            "「" + n.path + "」的阶段截止超出日期范围，请减少提前工作日",
          );
        return [{ ...cutoff, date }];
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  return {
    deadlines,
    nodes,
    sources,
    order,
    rankLeaves,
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

// Resolve the full graph before filtering to the binding constraint or to
// changed rows. Unconstrained plans never need to index display names.
export function dependencyNames(graph: Graph, prior?: Graph) {
  let label: ReturnType<typeof pathLabeler> | undefined;
  const resolved = new Map<Source, { path: string; short: string }>();
  return (source: Source, full = false) => {
    let row = resolved.get(source);
    if (!row) {
      label ??= pathLabeler([
        ...graph.sources.values(),
        ...(prior?.sources.values() ?? []),
      ]);
      const { name, path, repeated } = label(source);
      row = { path, short: repeated || name !== source.name ? path : name };
      resolved.set(source, row);
    }
    return full ? row.path : row.short;
  };
}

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
