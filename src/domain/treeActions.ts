import { splitTitle } from "./names.ts";
import { remapPredecessor } from "./dependencies.ts";
import {
  indexTree,
  canMoveTo,
  splitNode,
  workLineage,
  preserveOrigins,
  taskList,
  type TreeNode,
} from "./tree.ts";
import {
  duration,
  schedule,
  trimProfile,
  type Project,
  type Calendar,
  type Task,
} from "./plan.ts";

export type TreeIndex = ReturnType<typeof indexTree>;
export type Placement = "before" | "after" | "inside";

// Keep the path to each result. An ancestor match includes its descendants,
// but status filters always apply to the actual leaves.
export function outline(
  tree: TreeIndex,
  fold: string[],
  match: (n: TreeNode) => boolean,
  allow: (t: Task) => boolean,
  showEmpty = true,
) {
  const closed = new Set(fold);
  function visit(n: TreeNode, matched: boolean): TreeNode[] {
    matched ||= match(n);
    if (n.task) return matched && allow(n.task) ? [n] : [];
    const children = n.children.flatMap((c) => visit(c, matched));
    if (!children.length && !(matched && showEmpty)) return [];
    return closed.has(n.id) ? [n] : [n, ...children];
  }
  return tree.roots.flatMap((n) => visit(n, false));
}

export function destination(
  tree: TreeIndex,
  id: string,
  target: string,
  placement: Placement,
) {
  const point = tree.byId.get(target);
  if (id === target || (!point && (target || placement !== "inside")))
    throw Error("请选择其他节点");
  const parentId = placement === "inside" ? target : point!.parentId;
  if (!canMoveTo(tree, id, parentId))
    throw Error("不能移入自身、子孙节点或超出 32 层");
  const siblings = (
    parentId ? tree.byId.get(parentId)!.children : tree.roots
  ).filter((n) => n.id !== id);
  const index = siblings.findIndex((n) => n.id === target);
  const beforeId =
    placement === "inside"
      ? undefined
      : siblings[index + Number(placement === "after")]?.id;
  return { parentId, beforeId };
}

export function pathOf(tree: TreeIndex, id: string) {
  const path: string[] = [];
  for (let n = tree.byId.get(id); n; n = tree.byId.get(n.parentId))
    path.unshift(n.name);
  return path.join(" / ");
}

// Divide effort in hundredths of a person-day. If a workday straddles the
// split, both tasks retain their share of that day, including any pause.
export function splitEffort(
  p: Project,
  id: string,
  ids: [string, string],
  days: number,
  cal: Calendar,
) {
  const tree = indexTree(p);
  const task = tree.byId.get(id)?.task;
  if (!task || task.mode || task.actual) throw Error("只能拆分未完成的投入项");
  if (task.delivery)
    throw Error("双阶段交付不支持直接拆分人日，请用＋让子项继承完整排期");
  if (
    ids[0] === ids[1] ||
    ids.some(
      (key) =>
        !key ||
        key === p.id ||
        tree.byId.has(key) ||
        p.overheads?.some((item) => item.id === key) ||
        p.phases.some((m) => m.id === key) ||
        p.marks.some((m) => m.id === key),
    )
  )
    throw Error("子任务编号为空或重复");

  const left = Math.round(days * 100);
  const right = Math.round(task.days * 100) - left;
  if (
    !Number.isFinite(days) ||
    left < 1 ||
    right < 1 ||
    Math.abs(days * 100 - left) > 1e-6
  )
    throw Error("每项至少 0.01 人日，最多两位小数");

  // Use the same duration for scheduled and unscheduled tasks. The last
  // working day may have some of its original capacity left for the next task.
  const length = duration({ ...task, days: left / 100 });
  let remainder = -left;
  for (let i = 0; i < length; i++)
    remainder += Math.round((task.profile?.[i] ?? task.rate) * 100);
  const offset = remainder > 0 ? length - 1 : length;
  const profile = task.profile?.slice(offset) ?? [];
  if (remainder > 0) profile[0] = remainder / 100;
  let start = "";
  if (task.start) {
    const { timeline, end } = schedule(task, cal);
    if (!end || !timeline[offset]) throw Error("请检查原排期");
    start = timeline[offset].day;
  }
  const branch = splitNode(p, id, ids[0]);
  const first = branch.tasks[0];
  first.days = left / 100;
  first.profile = trimProfile(task.profile?.slice(0, length) ?? []);
  const second: Task = {
    ...first,
    lineage: [ids[1], ...branch.lineage!],
    id: ids[1],
    days: right / 100,
    order: 1,
    start,
    profile: trimProfile(profile),
  };
  first.name = splitTitle(task.name, 1);
  second.name = splitTitle(task.name, 2);
  delete first.baseline;
  delete first.description;
  delete second.description;
  branch.tasks.push(second);

  return branch;
}

export function makeLeaf(
  p: Project,
  id: string,
  days: number,
  projects: Project[] = [p],
  freshId?: string,
) {
  const tree = indexTree(p),
    node = tree.byId.get(id);
  if (!node?.feature || node.children.length > 1 || node.children[0]?.feature)
    throw Error("请先移出其他子项");
  const child = node.children[0]?.task,
    f = node.feature;
  if (!child && (!freshId || tree.byId.has(freshId)))
    throw Error("新执行项需要独立的工作编号");
  if (
    !child &&
    (!Number.isFinite(days) ||
      days < 0.01 ||
      days > 3000 ||
      Math.abs(days * 100 - Math.round(days * 100)) > 1e-6)
  )
    throw Error("请填写 0.01 至 3000 人日的工作量，最多两位小数");
  if (
    f.milestoneId &&
    child?.milestoneId &&
    f.milestoneId !== child.milestoneId
  )
    throw Error("上下级关联了不同里程碑，请先统一或解除其中一项");
  if (
    f.phaseDeadline &&
    child?.phaseDeadline &&
    (f.phaseDeadline.id !== child.phaseDeadline.id ||
      f.phaseDeadline.advance !== child.phaseDeadline.advance)
  )
    throw Error("上下级的阶段截止不同，请先统一或解除其中一项");
  const predecessors = [...(f.predecessors ?? [])];
  for (const edge of child?.predecessors ?? []) {
    const prev = predecessors.find((e) => e.id === edge.id);
    if (!prev) predecessors.push(edge);
    else if (
      (prev.type ?? "FS") !== (edge.type ?? "FS") ||
      prev.gate !== edge.gate ||
      prev.lag !== edge.lag
    )
      throw Error("上下级对同一前置项的约束不同，请先统一");
  }
  if (child)
    for (const q of projects)
      for (const n of indexTree(q).rows) {
        const refs = (n.task ?? n.feature!).predecessors ?? [];
        if (
          refs.some((e) => e.id === child.id) &&
          refs.some((e) => e.id === id)
        )
          throw Error("「" + n.name + "」同时依赖这两个节点，请先合并依赖");
      }
  const description = [
    ...new Set([f.description, child?.description].filter(Boolean)),
  ].join("\n\n");
  if (description.length > 10000)
    throw Error("合并描述超过 10000 字符，请先精简");
  const siblings = node.parentId
    ? tree.byId.get(node.parentId)!.children
    : tree.roots;
  siblings.forEach((n, i) => {
    (n.task ?? n.feature!).order = i;
  });
  const lineage = child ? workLineage(tree, node.children[0]) : [freshId!];
  preserveOrigins(tree, new Set(child ? [id, child.id] : [id]));
  const task: Task = {
    ...(child ?? { owner: f.owner ?? "", days, start: "", rate: 1 }),
    id,
    lineage,
    ...(predecessors.length ? { predecessors } : {}),
    ...(f.milestoneId ? { milestoneId: f.milestoneId } : {}),
    ...(f.phaseDeadline ? { phaseDeadline: f.phaseDeadline } : {}),
    name: f.name,
    kind: node.kind,
    order: f.order,
    splitFrom: f.splitFrom,
    mergedFrom: child?.id,
    baseline: f.baseline ?? child?.baseline,
    description: description || undefined,
  };
  p.features = p.features.filter((v) => v.id !== id);
  taskList(p, node.parentId).push(task);
  if (child) for (const q of projects) remapPredecessor(q, child.id, [id]);
}
