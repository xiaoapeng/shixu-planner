import { splitTitle } from "./names.ts";
import {
  schedule,
  type Calendar,
  type Data,
  type Item,
  type Project,
  type State,
} from "./plan.ts";
import { indexTree, workLineage, type TreeNode } from "./tree.ts";

export type BaselineNode = {
  due: string;
  release: string;
  source: string;
  relation: "same" | "inherited" | "split" | "merged" | "added";
};
export type ProjectBaseline = {
  revision: number;
  to?: string;
  calendar: Calendar;
  nodes: Record<string, BaselineNode>;
};
export type BaselineMap = Record<
  string,
  { original?: ProjectBaseline; approved?: ProjectBaseline }
>;

// Lookup only the referenced revision. A response from another selection
// must never masquerade as the approved plan.
export function projectBaseline(
  s: Pick<State, "baselines">,
  p: Project,
  original = false,
) {
  const ref =
    (original ? p.review?.original : p.review?.baseline) ?? p.review?.original;
  if (!ref || !s.baselines || !Object.hasOwn(s.baselines, p.id)) return;
  const pair = s.baselines[p.id];
  return [pair.approved, pair.original].find((base) => base?.revision === ref);
}
export function baselineNode(
  base: ProjectBaseline | undefined,
  id: string,
): BaselineNode | undefined {
  if (base && Object.hasOwn(base.nodes, id)) return base.nodes[id];
}

// Project the selected dates onto display items only. The plan, including
// legacy promises, remains intact for editing, exporting and undo.
export function withBaseline(item: Item, base?: ProjectBaseline): Item {
  const node = baselineNode(base, item.task.id);
  const task = { ...item.task, baseline: node?.due || undefined };
  if (task.delivery)
    task.delivery = {
      ...task.delivery,
      releaseBaseline: node?.release || undefined,
    };
  return { ...item, task };
}

const added: BaselineNode = {
  due: "",
  release: "",
  relation: "added",
  source: "",
};
function origin(node: TreeNode) {
  return (node.task ?? node.feature)?.splitFrom;
}
export function deriveBaseline(
  snapshot: Data,
  current: Project,
  revision: number,
  frozen?: ReadonlyMap<string, { end: string; release: string }>,
): ProjectBaseline {
  const project = snapshot.projects.find((p) => p.id === current.id);
  if (!project) throw Error("所选版本不含当前项目");
  const past = indexTree(project),
    live = indexTree(current);
  const calendar = snapshot.calendar;
  // Compute from the frozen work curve, ignoring actual dates and manual
  // promises even if the selected version already contains them.
  const dates = new Map<string, { due: string; release: string }>();
  for (const n of past.rows)
    if (n.task) {
      const { end, release } = frozen?.get(n.id) ?? schedule(n.task, calendar);
      dates.set(n.id, { due: end, release });
    }
  function targets(n: TreeNode) {
    if (n.task) return dates.get(n.id)!;
    let due = "",
      release = "";
    let complete = true,
      released = true,
      dual = false;
    for (const t of n.leaves) {
      const d = dates.get(t.id)!;
      if (!d.due) complete = false;
      if (due < d.due) due = d.due;
      dual ||= !!t.delivery;
      const gate = t.delivery ? d.release : d.due;
      if (!gate) released = false;
      if (release < gate) release = gate;
    }
    return {
      due: complete ? due : "",
      release: dual && released ? release : "",
    };
  }
  // Select the nearest work identity active in this particular snapshot.
  // A parent may have been removed, or its ID reused when a child was
  // absorbed. Neither operation changes the identity of the surviving work.
  const sources = new Map<string, string>();
  for (const n of past.rows)
    if (n.task) sources.set(workLineage(past, n)[0], n.id);
  const links = new Map<string, string>();
  const groups = new Map<string, number>();
  const explicit = new Set(live.rows.map(origin).filter(Boolean));
  for (const node of live.rows) {
    const path = workLineage(live, node);
    let source: string | undefined;
    for (const identity of path) {
      source = sources.get(identity);
      if (source) break;
    }
    // Legacy plans predate both markers. Never infer a transfer below
    // a marked summary just because a new sibling looks like old work.
    if (
      !source &&
      node.task &&
      !node.task.lineage &&
      !origin(node) &&
      !live.byId.get(node.parentId)?.feature?.lineage &&
      !explicit.has(node.parentId) &&
      past.byId.get(node.parentId)?.task
    ) {
      const parent = live.byId.get(node.parentId)!;
      const children = parent.leaves.filter((t) => !past.byId.has(t.id));
      const task = past.byId.get(node.parentId)!.task!;
      if (
        (children.length === 1 &&
          parent.children.length === 1 &&
          node.task.name === task.name &&
          node.task.days === task.days &&
          node.task.start === task.start &&
          node.task.owner === task.owner &&
          node.task.mode === task.mode &&
          node.task.waitDays === task.waitDays &&
          node.task.waitUnit === task.waitUnit &&
          node.task.rate === task.rate &&
          JSON.stringify(node.task.profile) === JSON.stringify(task.profile) &&
          JSON.stringify(node.task.delivery) ===
            JSON.stringify(task.delivery)) ||
        (children.length === 2 &&
          parent.children.length === 2 &&
          children.every(
            (t, i) =>
              // Old splits may have cut a surrogate pair. Match stored names
              // without rewriting historical snapshots.
              (t.name === splitTitle(task.name, i + 1) ||
                t.name === task.name.slice(0, 75) + " · " + (i + 1)) &&
              t.owner === task.owner &&
              t.rate === task.rate,
          ) &&
          Math.abs(children[0].days + children[1].days - task.days) < 1e-6)
      )
        source = node.parentId;
    }
    if (source) {
      links.set(node.id, source);
      if (node.task) groups.set(source, (groups.get(source) ?? 0) + 1);
    }
  }
  function match(node: TreeNode): BaselineNode {
    const old = past.byId.get(node.id);
    if (old?.feature && node.feature)
      return { ...targets(old), source: old.id, relation: "same" };
    const source = links.get(node.id);
    if (!source) return { ...added };
    return {
      ...dates.get(source)!,
      source,
      relation:
        (groups.get(source) ?? 0) > 1
          ? "split"
          : source === node.id
            ? "same"
            : node.task?.mergedFrom
              ? "merged"
              : "inherited",
    };
  }
  return {
    revision,
    to: project.to,
    calendar,
    nodes: Object.fromEntries(live.rows.map((n) => [n.id, match(n)])),
  };
}
