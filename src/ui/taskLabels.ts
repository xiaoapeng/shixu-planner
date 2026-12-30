import type { Mark, Task } from "../domain/plan.ts";
import type { Graph } from "../domain/relations.ts";
import {
  distinctLabels,
  duplicateNames,
  hasIdSuffix,
  visibleText,
} from "../domain/names.ts";

export function conflictItemLabels(
  items: readonly Pick<Task, "id" | "name">[],
) {
  const repeated = duplicateNames(items);
  // A literal title can look like another row with the completed badge.
  for (const { name } of items)
    if (visibleText(name).endsWith(" · 已完成")) repeated.add(name);
  return distinctLabels(items, repeated);
}

function quoteLabel(label: string) {
  return "「" + label.replace(/[「」]/gu, "$&$&") + "」";
}

// Keep literal names separate from list, batch and truncation markers.
export function batchTaskLabel(label: string) {
  return label === "无" || /[、/「」…]/u.test(label)
    ? quoteLabel(label)
    : label;
}

function duplicates(labels: Iterable<string>) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const label of labels) {
    if (seen.has(label)) repeated.add(label);
    seen.add(label);
  }
  return repeated;
}

// Compare against all choices, including items hidden by filtering or selection.
export function dependencyLabels(sources: Graph["sources"], marks: Mark[]) {
  const paths = new Map<string, string>();
  for (const [id, source] of sources) paths.set(id, visibleText(source.path));
  const repeatedPaths = duplicates(paths.values());
  const resolved = new Map<string, { name: string; path: string }>();
  // A literal "交付（a）" can collide with the label for "交付", and
  // appending its own id may in turn collide with another literal name.
  function needsId(path: string) {
    while (!repeatedPaths.has(path)) {
      if (!path.endsWith("）")) return false;
      const suffix = /（([\w-]+)）$/u.exec(path);
      if (!suffix) return false;
      const prefix = paths.get(suffix[1]);
      if (prefix === undefined || prefix + suffix[0] !== path) return false;
      path = prefix;
    }
    return true;
  }
  const dates = new Map(
    marks.map((m) => [m.id, visibleText(m.name) + " · " + m.date]),
  );
  const repeatedMarks = duplicates(dates.values());
  return {
    path(id: string, short = false) {
      let label = resolved.get(id);
      if (!label) {
        const path = paths.get(id);
        const source = sources.get(id);
        if (path === undefined || !source) return "前置项已移除（" + id + "）";
        const suffix = needsId(path) ? "（" + id + "）" : "";
        label = {
          name: visibleText(source.name) + suffix,
          path: path + suffix,
        };
        resolved.set(id, label);
      }
      return short ? label.name : label.path;
    },
    mark(id: string) {
      const label = dates.get(id);
      if (!label) return "里程碑已移除（" + id + "）";
      return repeatedMarks.has(label) ? label + "（" + id + "）" : label;
    },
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
