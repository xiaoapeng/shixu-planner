import type { Task } from "../domain/plan.ts";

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
