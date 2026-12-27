import { developmentCents, reserved } from "./delivery.ts";
import { overheadItem } from "./overhead.ts";
import {
  containers,
  schedule,
  type Data,
  type Project,
  type Task,
} from "./plan.ts";

// Apply the previously saved protections. Unlocking or shortening a freeze
// must commit separately, even when a batch replaces the entire project.
export function protectionError(before: Data, next: Data) {
  const projects = new Map(next.projects.map((p) => [p.id, p]));
  for (const project of before.projects) {
    const previous = containers(project).flatMap((f) => f.tasks);
    const until = project.freezeUntil;
    if (!until && !previous.some((t) => t.locked || t.delivery?.actual))
      continue;
    const current = projects.get(project.id);
    const tasks = current ? containers(current).flatMap((f) => f.tasks) : [];
    const byId = new Map(tasks.map((t) => [t.id, t]));
    function lockedFields(t: Task, data: Data) {
      const plan = schedule(t, data.calendar);
      return JSON.stringify([
        t.owner,
        t.start,
        t.rate,
        t.days,
        t.profile,
        t.delivery?.freeDevelopment,
        t.delivery?.freeRepair,
        t.delivery?.repair,
        t.delivery?.testDays,
        t.delivery?.unit,
        t.delivery?.strategy,
        t.delivery?.profile,
        plan.release,
        t.mode,
        t.waitDays,
        t.waitUnit,
        plan.start,
        plan.end,
        plan.timeline,
      ]);
    }
    for (const t of previous) {
      const updated = byId.get(t.id);
      // A confirmation locks the development inputs, not the derived dates.
      // Calendar corrections may still move its planned workdays. The repair
      // reserve may grow or shrink if the total changes by the same amount.
      if (
        updated &&
        t.delivery?.actual &&
        (!updated.delivery ||
          updated.start !== t.start ||
          updated.rate !== t.rate ||
          developmentCents(t) !== developmentCents(updated) ||
          JSON.stringify(t.profile) !== JSON.stringify(updated.profile))
      )
        return "「" + t.name + "」已开发准出，请先单独撤回准出再调整开发排期";
      if (!t.locked) continue;
      if (!updated || lockedFields(t, before) !== lockedFields(updated, next))
        return "任务「" + t.name + "」已锁定，请先单独解锁再调整排期或删除";
    }
    if (!until) continue;
    // Compare both directions so newly added tasks and calendar edits
    // cannot silently introduce additional work into the frozen period.
    function frozen(list: Task[], data: Data, end: string, p?: Project) {
      const entries = new Map<string, string>();
      for (const t of list) {
        if (!t.start || t.start > end) continue;
        const plan = schedule(t, data.calendar);
        if (t.mode && plan.start && plan.start <= end)
          entries.set(
            t.id,
            JSON.stringify([
              t.mode,
              t.owner,
              plan.start,
              plan.end > end ? end : plan.end,
            ]),
          );
        const slots = plan.slots.filter((s) => s.day <= end);
        if (slots.length)
          entries.set(
            t.id,
            JSON.stringify([
              t.owner,
              slots,
              slots.filter((s) => reserved(t, plan.release, s.day)),
              plan.release && plan.release <= end ? plan.release : "",
              plan.repairSlots.filter((s) => s.day <= end),
              plan.release && plan.end <= end ? plan.end : "",
            ]),
          );
      }
      if (p)
        for (const input of p.overheads ?? []) {
          const slots = overheadItem(input, p, data.calendar).slots.filter(
            (s) => s.day <= end,
          );
          if (slots.length)
            entries.set(
              input.id,
              JSON.stringify(["overhead", input.owner, slots]),
            );
        }
      return entries;
    }
    const oldSlots = frozen(previous, before, until, project);
    const newSlots = frozen(tasks, next, until, current);
    if (
      oldSlots.size !== newSlots.size ||
      [...oldSlots].some(([id, value]) => newSlots.get(id) !== value)
    )
      return (
        "项目「" +
        project.name +
        "」已冻结至 " +
        until +
        "（含），请先单独调整冻结期"
      );
  }
}
