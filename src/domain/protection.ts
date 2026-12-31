import { developmentCents, reserved } from "./delivery.ts";
import { distinctLabels } from "./names.ts";
import { overheadItem } from "./overhead.ts";
import { samePlanValue } from "./planValue.ts";
import {
  containers,
  schedule,
  type Calendar,
  type Data,
  type Project,
  type Task,
} from "./plan.ts";
import { workLabels } from "./workLabels.ts";

// Calendar changes affect every project. Resolve the full path only when
// reporting the first blocked item, including work outside the current view.
export function protectedWorkPath(data: Data, project: Project, id: string) {
  const name = distinctLabels(data.projects).get(project.id)!;
  const path = workLabels(data).get(id)!.path;
  return name + path.slice(project.name.length);
}

// The merge preview can compare inputs without a calendar. On save we also
// compare the resulting dates and loads, including changes to the calendar.
function lockedInputs(t: Task) {
  return [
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
    t.mode,
    t.waitDays,
    t.waitUnit,
  ];
}

export function lockedInputsChanged(a: Task, b: Task) {
  return JSON.stringify(lockedInputs(a)) !== JSON.stringify(lockedInputs(b));
}

// A hierarchy edit can change traversal order, and older snapshots can
// store review fields in a different order. Compare facts by stable id.
export function sameRedoProtections(before: Data, after: Data) {
  if (
    before.people.length !== after.people.length ||
    before.projects.length !== after.projects.length
  )
    return false;
  const people = new Set(after.people.map((p) => p.id));
  if (before.people.some((p) => !people.has(p.id))) return false;
  const projects = new Map(after.projects.map((p) => [p.id, p]));
  function facts(project: Project) {
    const entries = new Map<string, unknown>();
    for (const { tasks } of containers(project)) {
      for (const t of tasks) {
        const { actual, repairing } = t.delivery ?? {};
        if (t.locked || t.actual || actual || repairing)
          entries.set(t.id, [!!t.locked, t.actual, actual, !!repairing]);
      }
    }
    return entries;
  }
  for (const p of before.projects) {
    const q = projects.get(p.id);
    if (
      !q ||
      p.freezeUntil !== q.freezeUntil ||
      !samePlanValue(p.review, q.review)
    )
      return false;
    const old = facts(p);
    const current = facts(q);
    if (old.size !== current.size) return false;
    for (const [id, value] of old)
      if (!samePlanValue(value, current.get(id))) return false;
  }
  return true;
}

// The repair budget can change if the development portion stays the same.
export function changesReleasedDevelopment(saved: Task, next: Task) {
  return (
    !!saved.delivery?.actual &&
    (!next.delivery ||
      next.start !== saved.start ||
      next.rate !== saved.rate ||
      developmentCents(saved) !== developmentCents(next) ||
      JSON.stringify(saved.profile) !== JSON.stringify(next.profile))
  );
}

export function frozenTask(t: Task, calendar: Calendar, end: string) {
  if (!t.start || t.start > end) return;
  const plan = schedule(t, calendar);
  const slots = plan.slots.filter((s) => s.day <= end);
  if (slots.length)
    return JSON.stringify([
      t.owner,
      slots,
      slots.filter((s) => reserved(t, plan.release, s.day)),
      plan.release && plan.release <= end ? plan.release : "",
      plan.repairSlots.filter((s) => s.day <= end),
      plan.release && plan.end <= end ? plan.end : "",
    ]);
  if (t.mode && plan.start && plan.start <= end)
    return JSON.stringify([
      t.mode,
      t.owner,
      plan.start,
      plan.end > end ? end : plan.end,
    ]);
}

// Apply the previously saved protections. Unlocking or shortening a freeze
// must commit separately, even when a batch replaces the entire project.
export function protectionError(before: Data, next: Data) {
  const projects = new Map(next.projects.map((p) => [p.id, p]));
  let calendarMatches: boolean | undefined;
  const sameCalendar = () =>
    (calendarMatches ??= samePlanValue(before.calendar, next.calendar));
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
        ...lockedInputs(t),
        plan.release,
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
      if (updated && changesReleasedDevelopment(t, updated))
        return "「" + t.name + "」已开发准出，请先单独撤回准出再调整开发排期";
      if (!t.locked) continue;
      if (
        !updated ||
        (sameCalendar()
          ? lockedInputsChanged(t, updated)
          : lockedFields(t, before) !== lockedFields(updated, next))
      )
        return (
          "任务「" +
          protectedWorkPath(before, project, t.id) +
          "」已锁定，请先单独解锁再调整排期或删除"
        );
    }
    if (!until) continue;
    const blocked = (path: string) =>
      "「" +
      path +
      "」所在项目已冻结至 " +
      until +
      "（含），请先单独调整冻结期";
    // A rename or reorder does not change the calendar, slot curve or
    // release cutoffs. Match by id and only materialize changed schedules.
    for (const t of previous) {
      const updated = byId.get(t.id);
      if (updated) {
        byId.delete(t.id);
        if (sameCalendar() && (t.locked || !lockedInputsChanged(t, updated)))
          continue;
      }
      const old = frozenTask(t, before.calendar, until);
      const value = updated && frozenTask(updated, next.calendar, until);
      if (old !== value)
        return blocked(
          old === undefined
            ? protectedWorkPath(next, current!, t.id)
            : protectedWorkPath(before, project, t.id),
        );
    }
    if (current)
      for (const t of byId.values())
        if (frozenTask(t, next.calendar, until) !== undefined)
          return blocked(protectedWorkPath(next, current, t.id));

    // Project boundaries and phases can redistribute unchanged overheads.
    if (!project.overheads?.length && !current?.overheads?.length) continue;
    if (
      current &&
      sameCalendar() &&
      current.from === project.from &&
      current.to === project.to &&
      samePlanValue(project.phases, current.phases) &&
      samePlanValue(project.overheads, current.overheads)
    )
      continue;
    function frozenOverheads(data: Data, end: string, p?: Project) {
      const entries = new Map<string, string>();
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
    const oldSlots = frozenOverheads(before, until, project);
    const newSlots = frozenOverheads(next, until, current);
    for (const [id, value] of oldSlots)
      if (newSlots.get(id) !== value)
        return blocked(protectedWorkPath(before, project, id));
    if (current && newSlots.size > oldSlots.size)
      for (const id of newSlots.keys())
        if (!oldSlots.has(id))
          return blocked(protectedWorkPath(next, current, id));
  }
}
