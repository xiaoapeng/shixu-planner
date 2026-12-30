import { dependencyWarnings } from "./dependencies.ts";
import { comparedWorkLabels, workLabels } from "./workLabels.ts";
import {
  analyze,
  forecastDue,
  containers,
  validDate,
  fmt,
  schedule,
  type Calendar,
  type Project,
  type Data,
  type Item,
  type State,
  type Task,
  type User,
} from "./plan.ts";

export type Progress = {
  task: string;
  status: "active" | "blocked" | "review";
  note?: string;
  remaining?: number;
  at: number;
};
export type EffortStage = "development" | "repair" | "overhead";
export type WorkEvent = {
  project: string;
  task: string;
  title: string;
  person: string;
  day: string;
  at: number;
  by: string;
  action: string;
  stage?: EffortStage;
  days?: number;
};
export type LedgerEntry = WorkEvent & { stage: EffortStage; days: number };
// Stable values stored in historical work_events and indexed by work_heads.
// UI wording may change independently in transitions.
export const transitionActions = {
  release: "开发准出",
  repair: "开始修复",
  regress: "提交回归",
  withdraw: "撤回准出",
  deliver: "完整交付",
  reopen: "重新打开",
} as const;
export type Transition = keyof typeof transitionActions;
export const transitions: Record<Transition, string> = { ...transitionActions };
export const withdrawnDeliveryAction = "撤回交付";
const stepActions = new Set<string>(Object.values(transitionActions));
export const isTransitionAction = (action: string) => stepActions.has(action);
export const effortStages = {
  development: "开发",
  repair: "修复",
  overhead: "公共投入",
} as const;

export function releasable(
  task: Task,
  project: Project,
  calendar: Calendar,
  step: Transition,
  now: string,
) {
  if (
    !task.delivery ||
    !["release", "deliver", "withdraw", "reopen"].includes(step)
  )
    return { days: 0, error: "该步骤不能调整预留" };
  const plan = schedule(task, calendar);
  const slots = plan.timeline.filter(
    (slot) =>
      slot.load > 0 &&
      slot.day > now &&
      (step === "release" || step === "withdraw"
        ? slot.day <= plan.release
        : slot.day > plan.release),
  );
  const days = fmt(slots.reduce((n, s) => n + s.load, 0));
  const error = task.locked
    ? "任务已锁定"
    : project.freezeUntil && slots.some((s) => s.day <= project.freezeUntil!)
      ? "涉及冻结期内的投入"
      : "";
  return { days, error };
}

export function previousStepDay(
  events: (WorkEvent & { archived?: true })[] | undefined,
  project: string,
  task: string,
) {
  return events?.findLast(
    (e) =>
      !e.archived &&
      e.project === project &&
      e.task === task &&
      isTransitionAction(e.action),
  )?.day;
}

// Run against a copy of the saved task on both client and server.
export function transitionTask(
  task: Task,
  step: Transition,
  day: string,
  now: string,
  previous?: string,
) {
  if (!task.delivery || !task.start || task.mode)
    return "请先为双阶段工作安排日期";
  if (!validDate(day) || day > now) return "请填写不晚于今天的实际日期";
  if (previous && day < previous && step !== "release")
    return "日期不能早于上一次流转 " + previous;
  const d = task.delivery;
  if (step === "reopen") {
    if (!task.actual || !d.actual || day < task.actual)
      return "仅完整交付后可以重新打开";
    delete task.actual;
    delete d.freeRepair;
    d.repairing = true;
    return;
  }
  if (task.actual) return "已经完整交付，请先重新打开";
  if (step === "release") {
    if (d.actual) return "已经开发准出";
    d.actual = day;
    return;
  }
  if (!d.actual || day < d.actual) return "操作日期不能早于实际准出";
  if (step === "withdraw") {
    delete d.actual;
    delete d.freeDevelopment;
    delete d.repairing;
    return;
  }
  if (step === "repair") {
    if (d.repairing) return "已经在修复中";
    d.repairing = true;
    return;
  }
  if (step === "regress") {
    if (!d.repairing) return "只有修复中可以提交回归";
    delete d.repairing;
    return;
  }
  if (step === "deliver") {
    if (d.repairing) return "请先提交回归，再确认完整交付";
    task.actual = day;
    return;
  }
  return "无效的流转操作";
}

export const workHistoryPageSize = 20;
export type WorkState = {
  historyCounts?: Record<string, number>;
  events?: WorkEvent[];
  ledger?: LedgerEntry[];
  person?: string;
  progress: Progress[];
  accounts?: (User & { person?: string })[];
};
export type WorkAction = { revision: number } & (
  | {
      op: "logEffort";
      task: string;
      stage: EffortStage;
      day: string;
      days: number;
    }
  | ({
      op: "transition";
      task: string;
      step: Transition;
      day: string;
    } & (
      | { releaseUnused: true; releasePreviewDay: string }
      | { releaseUnused?: never; releasePreviewDay?: never }
    ))
  | { op: "verifyEffort"; project: string }
  | { op: "bind"; person: string; account: string }
  | {
      op: "progress";
      task: string;
      status: Progress["status"] | "idle";
      note?: string;
      remaining?: number;
    }
  | { op: "accept"; task: string; actual: string }
);
export function executionValues(task: Task, progress?: Progress): string[] {
  if (task.actual) return [task.delivery ? "已交付" : "已完成"];
  if (task.delivery) {
    const stage = task.delivery.actual
      ? task.delivery.repairing
        ? "修复中"
        : "验收中"
      : progress
        ? "开发中"
        : "未开始";
    if (progress?.status === "blocked")
      return [stage + " · 受阻", stage, "受阻"];
    if (progress?.status === "review")
      return [stage + " · 待确认", stage, "待验收"];
    return [stage];
  }
  if (!progress) return ["未开始"];
  return [
    { active: "进行中", blocked: "受阻", review: "待验收" }[progress.status],
  ];
}
export function executionLabel(task: Task, progress?: Progress) {
  return executionValues(task, progress)[0];
}
export function planLabel(item: Item, day: string) {
  if (item.task.mode === "unknown") return "待估算";
  if (!item.end) return "未排期";
  if (day < item.start) return "计划未开始";
  if (day > item.end) return "计划期已过";
  if (day === item.end) return "今日到期";
  return "计划进行中";
}

// Compare the first and last committed versions of a burst. Don't retain
// any plan or account data in browser storage or cross identity boundaries.
export function changesForPerson(before: State, after: State) {
  const person = after.work?.person;
  if (
    !person ||
    before.id !== after.id ||
    before.me.id !== after.me.id ||
    before.work?.person !== person
  )
    return [];
  const personal = (s: State) =>
    new Map(
      [...analyze(s.data).items].filter(([, i]) => i.task.owner === person),
    );
  const a = personal(before),
    b = personal(after);
  const removed = [...a.keys()].filter((id) => !b.has(id));
  const lines: string[] = [];
  let currentLabels: ReturnType<typeof workLabels> | undefined;
  let previousLabels: ReturnType<typeof workLabels> | undefined;
  for (const [id, item] of b) {
    const prev = a.get(id);
    const changes: string[] = [];
    const due = forecastDue(item.task, item.end);
    if (!prev) changes.push("新增" + (due ? " · " + due + " 到期" : ""));
    else {
      const previousDue = forecastDue(prev.task, prev.end);
      if (prev.release !== item.release)
        changes.push(
          "预计准出 " +
            (prev.release || "未排期") +
            " → " +
            (item.release || "未排期"),
        );
      if (item.task.delivery?.actual !== prev.task.delivery?.actual)
        changes.push(
          item.task.delivery?.actual
            ? "开发准出 " + item.task.delivery.actual
            : "撤回准出",
        );
      if (item.task.actual !== prev.task.actual)
        changes.push(
          item.task.actual ? "实际完成 " + item.task.actual : "撤回完成",
        );
      if (previousDue !== due)
        changes.push(
          "交期 " + (previousDue || "未排期") + " → " + (due || "未排期"),
        );
      else if (prev.end !== item.end)
        changes.push(
          "计划结束 " + (prev.end || "未排期") + " → " + (item.end || "未排期"),
        );
      else if (prev.start !== item.start)
        changes.push(
          "开始 " + (prev.start || "未排期") + " → " + (item.start || "未排期"),
        );
      if (item.task.days !== prev.task.days)
        changes.push(
          "投入 " + prev.task.days + " → " + item.task.days + " 人日",
        );
      else if (
        prev.start === item.start &&
        prev.end === item.end &&
        JSON.stringify(prev.slots) !== JSON.stringify(item.slots)
      )
        changes.push("逐日投入已调整");
      if (prev.task.name !== item.task.name) changes.push("名称已变更");
    }
    if (changes.length) {
      if (!currentLabels && removed.length)
        [previousLabels, currentLabels] = comparedWorkLabels(
          before.data,
          after.data,
        );
      currentLabels ??= workLabels(after.data);
      lines.push(currentLabels.get(id)!.path + " · " + changes.join(" · "));
    }
  }
  for (const id of removed) {
    previousLabels ??= workLabels(before.data);
    lines.push(previousLabels.get(id)!.path + " · 已移出我的任务");
  }
  return lines;
}

export function acceptanceWarnings(data: Data, id: string, actual: string) {
  const next = structuredClone(data);
  for (const p of next.projects)
    for (const f of containers(p)) {
      const task = f.tasks.find((t) => t.id === id);
      if (task) {
        task.actual = actual;
        return dependencyWarnings(data, next);
      }
    }
  return [];
}
