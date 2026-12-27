import {
  baselineNode,
  projectBaseline,
  type BaselineMap,
} from "./baselines.ts";
import { reserved } from "./delivery.ts";
import type { Progress } from "./execution.ts";
import { groupRisks } from "./dependencies.ts";
import {
  add,
  compareDue,
  forecastDue,
  work,
  type Calendar,
  type Data,
  type Item,
  type Member,
  type Model,
} from "./plan.ts";

export type WorkRow = {
  item: Item;
  progress?: Progress;
  risks: string[];
};

function firstDay({ item }: WorkRow) {
  return item.slots[0]?.day || item.start;
}

function rowDue({ item }: WorkRow) {
  return forecastDue(item.task, item.end);
}

export function personalWork(
  data: Data,
  model: Model,
  person: string,
  progress: Progress[],
  today: string,
  baselines?: BaselineMap,
) {
  const all: WorkRow[] = [];
  if (person && model.people.has(person)) {
    const dependencies = groupRisks(data);
    const feedback = new Map(progress.map((p) => [p.task, p]));
    for (const item of model.items.values()) {
      const { task, project, overhead, start, end } = item;
      if (task.owner !== person) continue;
      const due = forecastDue(task, end);
      const current = overhead ? undefined : feedback.get(task.id);
      const risks: string[] = [];
      if (!task.actual) {
        if (model.errors.has(task.id)) risks.push("人力超载");
        if (!overhead) {
          const risk = dependencies.get(task.id);
          const base = projectBaseline({ baselines }, project);
          const node = baselineNode(base, task.id);
          function compare(
            target: string | undefined,
            date: string,
            label: string,
          ) {
            if (!base || !target || date <= target) return;
            const { delta } = compareDue(target, date, base.calendar);
            risks.push(label + (delta === 0 ? "（相差 0 工作日）" : ""));
          }
          if (current?.status === "blocked") risks.push("受阻");
          if (task.delivery && !task.delivery.actual && item.release) {
            if (item.release < today) risks.push("准出已逾期");
            compare(node?.release, item.release, "准出晚于基线");
          }
          if (due && due < today) risks.push("已逾期");
          if ((start && start < project.from) || due > project.to)
            risks.push("超周期");
          compare(node?.due, due, "晚于基线");
          if (risk?.violations.length) risks.push("前置冲突");
          if (risk?.deadlines.some((d) => due > d.date)) risks.push("阶段超期");
          if (risk?.marks.some((m) => due > m.date)) risks.push("超出里程碑");
        }
      }
      all.push({ item, progress: current, risks });
    }
  }

  all.sort((a, b) => (rowDue(a) || "~").localeCompare(rowDue(b) || "~"));
  const pending = all.filter(({ item }) => !item.overhead && !item.task.actual);
  const horizon = add(today, 7);
  return {
    即将开始: pending
      .filter(
        (r) =>
          !r.item.task.delivery?.actual &&
          firstDay(r) > today &&
          firstDay(r) <= horizon,
      )
      .sort((a, b) => firstDay(a).localeCompare(firstDay(b))),
    即将到期: pending.filter((row) => {
      const date = rowDue(row),
        { item } = row;
      return (
        (date >= today && date <= horizon) ||
        (!item.task.delivery?.actual &&
          item.release >= today &&
          item.release <= horizon)
      );
    }),
    风险: all.filter((r) => r.risks.length),
    全部: all,
    待排: pending.filter(({ item }) => !item.end),
    已完成: all.filter(({ item }) => item.task.actual),
    公共投入: all.filter(({ item }) => item.overhead),
  };
}

// Completed tasks keep their original bookings. Contacts for events and
// waits appear on the day but never create capacity usage.
export function tasksOn(rows: WorkRow[], day: string, calendar: Calendar) {
  return rows.flatMap((row) => {
    const { start, end, slots, task } = row.item;
    if (
      !start ||
      day < start ||
      day > end ||
      !reserved(task, row.item.release, day)
    )
      return [];
    const load = slots.find((s) => s.day === day)?.load ?? 0;
    const follow =
      task.mode === "event" ||
      (task.mode === "wait" &&
        (task.waitUnit === "calendar" || work(day, calendar)));
    return load || follow ? [{ ...row, load }] : [];
  });
}

export function teamFeedback(
  model: Model,
  member: Member,
  progress: Progress[],
) {
  const rows: WorkRow[] = [];
  for (const entry of progress) {
    const item = model.items.get(entry.task);
    if (
      item &&
      !item.overhead &&
      (member.manager || member.projects.includes(item.project.id))
    )
      rows.push({ item, progress: entry, risks: [] });
  }
  const review = (r: WorkRow) =>
    Number(!r.item.task.actual && r.progress?.status === "review");
  return rows.sort(
    (a, b) => review(b) - review(a) || b.progress!.at - a.progress!.at,
  );
}
