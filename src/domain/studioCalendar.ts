import {
  containers,
  MAX_WORKDAYS,
  validDate,
  work,
  workdayCounter,
  workdayDelta,
  type Calendar,
  type Data,
} from "./plan.ts";
import { protectedWorkPath } from "./protection.ts";

/** Inclusive fixed reservation. Integer hundredths keep it aligned with schedule(). */
export function fixedStudioDays(
  from: string,
  to: string,
  rate: number,
  calendar: Calendar,
  workdays?: ReturnType<typeof workdayCounter>,
) {
  if (!validDate(from) || !validDate(to) || to < from)
    throw Error("请核对固定投入的起止日期");
  const cents = Math.round(rate * 100);
  if (
    !Number.isFinite(rate) ||
    cents < 1 ||
    cents > 100 ||
    Math.abs(cents - rate * 100) > 1e-6
  )
    throw Error("每天固定投入须为 0.01 至 1 人日，最多两位小数");
  const count = workdays
    ? workdays(from, to)
    : workdayDelta(from, to, calendar) + Number(work(from, calendar));
  if (!count) throw Error("固定投入区间内没有工作日，请调整日期");
  if (count > MAX_WORKDAYS || count * cents > 300000)
    throw Error("固定投入超过 3600 个工作日或 3000 人日，请缩短区间");
  return (count * cents) / 100;
}

/** Update only unchanged reservations in a detached draft. Never alter the saved plan. */
export function refreshStudioCalendar(
  before: Data,
  next: Data,
  origins?: ReadonlyMap<string, string>,
) {
  if (
    !next.projects.some((p) => p.studio?.fixed.length) ||
    JSON.stringify(before.calendar) === JSON.stringify(next.calendar)
  )
    return;
  const previous = new Map(before.projects.map((p) => [p.id, p]));
  const workdays = workdayCounter(next.calendar);
  for (const project of next.projects) {
    if (!project.studio?.fixed.length) continue;
    const old = previous.get(project.id);
    if (!old?.studio?.fixed.length) continue;
    const fixed = new Map(old.studio.fixed.map((f) => [f.id, f]));
    const original = new Map(
      containers(old).flatMap((f) => f.tasks.map((t) => [t.id, t] as const)),
    );
    const nextTasks = new Map(
      containers(project).flatMap((f) =>
        f.tasks.map((t) => [t.id, t] as const),
      ),
    );
    for (const { id, from, to, rate } of project.studio.fixed) {
      const originalId = origins?.get(id) ?? id;
      const prior = fixed.get(originalId);
      const task = nextTasks.get(id);
      if (
        !task ||
        prior?.from !== from ||
        prior.to !== to ||
        prior.rate !== rate ||
        task.days !== original.get(originalId)?.days ||
        task.rate !== rate ||
        task.start !== from ||
        task.profile ||
        task.mode ||
        task.delivery
      )
        continue;
      try {
        task.days = fixedStudioDays(from, to, rate, next.calendar, workdays);
      } catch (e) {
        const range = from === to ? from : from + " 至 " + to;
        throw Error(
          "「" +
            protectedWorkPath(next, project, id) +
            "」（" +
            range +
            "）" +
            (e instanceof Error ? e.message : "固定投入无效"),
        );
      }
    }
  }
}
