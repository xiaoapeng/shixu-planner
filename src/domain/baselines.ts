import {
  schedule,
  type Calendar,
  type Data,
  type Item,
  type Project,
  type State,
} from "./plan.ts";
import { indexTree, type TreeNode } from "./tree.ts";

export type BaselineNode = {
  due: string;
  release: string;
  source: string;
  relation: "same" | "inherited" | "split" | "merged" | "added";
};
export type ProjectBaseline = {
  revision: number;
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
      const { end, release } = schedule(n.task, calendar);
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
  // Explicit origin survives drag and nested splits. On old plans without
  // it only infer a conversion under the original, still-present leaf ID.
  const links = new Map<string, string>();
  const groups = new Map<string, number>();
  const explicit = new Set(live.rows.map(origin).filter(Boolean));
  for (const node of live.rows) {
    if (past.byId.has(node.id)) continue;
    let key = origin(node);
    if (
      !key &&
      node.task &&
      !explicit.has(node.parentId) &&
      past.byId.get(node.parentId)?.task
    ) {
      const parent = live.byId.get(node.parentId)!;
      const children = parent.leaves.filter((t) => !past.byId.has(t.id));
      const task = past.byId.get(node.parentId)!.task!;
      if (
        (children.length === 1 &&
          parent.children.length === 1 &&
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
              t.name === task.name.slice(0, 75) + " · " + (i + 1) &&
              t.owner === task.owner &&
              t.rate === task.rate,
          ) &&
          Math.abs(children[0].days + children[1].days - task.days) < 1e-6)
      )
        key = node.parentId;
    }
    const seen = new Set<string>();
    while (key && !past.byId.has(key) && !seen.has(key)) {
      seen.add(key);
      const link = live.byId.get(key);
      key = link && origin(link);
    }
    if (key && past.byId.get(key)?.task) {
      links.set(node.id, key);
      if (node.task) groups.set(key, (groups.get(key) ?? 0) + 1);
    }
  }
  function match(node: TreeNode): BaselineNode {
    const old = past.byId.get(node.id);
    if (!old) {
      const source = links.get(node.id);
      if (!source) return { ...added };
      return {
        ...dates.get(source)!,
        source,
        relation: (groups.get(source) ?? 0) > 1 ? "split" : "inherited",
      };
    }
    if (old.feature && node.task) {
      const removed = old.leaves.filter((t) => !live.byId.has(t.id));
      const source =
        removed.find((t) => t.id === node.task?.mergedFrom) ??
        (removed.length === 1 ? removed[0] : undefined);
      if (source)
        return {
          ...dates.get(source.id)!,
          source: source.id,
          relation: "merged",
        };
      if (!removed.length) return { ...added };
      return { ...targets(old), source: old.id, relation: "merged" };
    }
    return { ...targets(old), source: old.id, relation: "same" };
  }
  return {
    revision,
    calendar,
    nodes: Object.fromEntries(live.rows.map((n) => [n.id, match(n)])),
  };
}
