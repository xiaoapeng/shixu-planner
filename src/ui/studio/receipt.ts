import { dependencyTaskLabel } from "../taskLabels.ts";
import type { Command } from "./draft.ts";

const actions = {
  priority: "调整优先级",
  merge: "合并批次",
  split: "拆分批次",
  move: "调整日期",
  fix: "设置固定投入",
  release: "清除日期与人选",
  assign: "分配负责人",
  link: "添加依赖",
  unlink: "解除依赖",
};

export function receiptAction(cmd: Command, label: (id: string) => string) {
  const task = (id: string) => dependencyTaskLabel(label(id));
  if (cmd.kind === "effort")
    return `改工作量为 ${cmd.days} 人日 · ${task(cmd.id)}`;
  const action = actions[cmd.kind];
  if (cmd.kind === "link" || cmd.kind === "unlink")
    return `${action} · ${task(cmd.id)} → ${task(cmd.target)}`;
  const ids =
    "ids" in cmd ? cmd.ids : "target" in cmd ? [cmd.id, cmd.target] : [cmd.id];
  return action + " · " + ids.map(task).join("、");
}
