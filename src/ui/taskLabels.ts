import type { Mark, Task } from "../domain/plan.ts";
import type { Graph } from "../domain/relations.ts";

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
  const repeatedPaths = duplicates(Array.from(sources.values(), (s) => s.path));
  const dates = new Map(marks.map((m) => [m.id, m.name + " · " + m.date]));
  const repeatedMarks = duplicates(dates.values());
  return {
    path(id: string, short = false) {
      const source = sources.get(id);
      if (!source) return "前置项已移除（" + id + "）";
      const label = short ? source.name : source.path;
      return repeatedPaths.has(source.path) ? label + "（" + id + "）" : label;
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
  return t.role ? "待分配 · " + t.role : "未指派";
}

export function releasedCapacityLabels(d: Task["delivery"]) {
  const labels: string[] = [];
  if (d?.freeDevelopment)
    labels.push("已释放 " + d.freeDevelopment + " 后的开发人力");
  if (d?.freeRepair) labels.push("已释放 " + d.freeRepair + " 后的修复人力");
  return labels;
}
