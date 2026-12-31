import type { Mark, Project, Task } from "../domain/plan.ts";
import type { Graph, Source } from "../domain/relations.ts";
import {
  distinctLabels,
  duplicateNames,
  hasIdSuffix,
  labelKey,
  labelLookup,
  milestoneCaptions,
  type pathLabeler,
  visibleText,
} from "../domain/names.ts";

export function conflictItemLabels(
  items: readonly Pick<Task, "id" | "name">[],
) {
  const repeated = duplicateNames(items);
  // A literal title can look like another row with the completed badge.
  for (const { name } of items)
    if (labelKey(name).endsWith(" · 已完成")) repeated.add(name);
  return distinctLabels(items, repeated);
}

// The two project pickers use different shortcuts. Keep the same project
// identifiable in both lists and in the filtered results.
export function dependencyProjectLabels(
  projects: readonly Pick<Project, "name" | "id">[],
) {
  const repeated = duplicateNames([
    ...projects,
    { name: "全组项目" },
    { name: "当前项目" },
  ]);
  return distinctLabels(projects, repeated);
}

export function quoteLabel(label: string) {
  return "「" + label.replace(/[「」]/gu, "$&$&") + "」";
}

// A literal task name or person name may contain the separator itself.
export function singleTaskLabel(task: string, owner = "未指派") {
  const part = (label: string) =>
    /[·「」]/u.test(label) ? quoteLabel(label) : label;
  // The task labeler has already delimited literal names ending in an ID.
  return (hasIdSuffix(task) ? task : part(task)) + " · " + part(owner);
}

// Keep literal names separate from list, batch and truncation markers.
export function batchTaskLabel(label: string) {
  return labelKey(label) === "无" || /[、/「」…]/u.test(label)
    ? quoteLabel(label)
    : label;
}

// A dependency path includes ordinary slashes. Quote only text that could
// be mistaken for the arrow, a list separator or the release annotation.
export function dependencyTaskLabel(label: string) {
  return /[→、，「」]|·\s*开发准出$/u.test(labelKey(label))
    ? quoteLabel(label)
    : label;
}

// Use both project paths across projects, otherwise keep unique names short.
// A literal name ending in another task's ID may still need its own ID.
export function distinguishSources(label: ReturnType<typeof pathLabeler>) {
  return (node: Source, crossProject = false) => {
    const name = label(node);
    return crossProject || name.repeated || name.name !== node.name
      ? name.path
      : undefined;
  };
}

export { milestoneCaptions };

export function milestoneLabels(marks: readonly Mark[]) {
  const titles = milestoneCaptions(marks);
  return (id: string, short = false) =>
    titles.get(id)?.[short ? "short" : "full"] ?? "里程碑已移除（" + id + "）";
}

// Compare against all choices, including items hidden by filtering or selection.
export function dependencyLabels(sources: Graph["sources"], marks: Mark[]) {
  const paths = labelLookup();
  for (const [id, source] of sources) paths.add(id, source.path);
  const resolved = new Map<string, { name: string; path: string }>();
  return {
    path(id: string, short = false) {
      let label = resolved.get(id);
      if (!label) {
        const path = paths.labels.get(id);
        const source = sources.get(id);
        if (path === undefined || !source) return "前置项已移除（" + id + "）";
        const suffix = paths.needsId(path.key) ? "（" + id + "）" : "";
        label = {
          name: visibleText(source.name) + suffix,
          path: path.text + suffix,
        };
        resolved.set(id, label);
      }
      return short ? label.name : label.path;
    },
    mark: milestoneLabels(marks),
  };
}

export function taskMeasure(t: Task, amount = (n: number) => n + " 人日") {
  if (t.mode === "unknown") return "待估算";
  if (t.mode === "event") return "事件";
  if (t.mode === "wait")
    return (
      "等待 " + t.waitDays + (t.waitUnit === "work" ? " 工作日" : " 自然日")
    );
  return amount(t.days);
}

export function taskOwner(t: Task, name?: string) {
  if (name) return name;
  if (t.mode === "event" || t.mode === "wait") return "无负责人";
  if (!t.role) return "未指派";
  const role =
    hasIdSuffix(t.role) || /[「」]/u.test(t.role) ? quoteLabel(t.role) : t.role;
  return "待分配 · " + role;
}

export function releasedCapacityLabels(d: Task["delivery"]) {
  const labels: string[] = [];
  if (d?.freeDevelopment)
    labels.push("已释放 " + d.freeDevelopment + " 后的开发人力");
  if (d?.freeRepair) labels.push("已释放 " + d.freeRepair + " 后的修复人力");
  return labels;
}
