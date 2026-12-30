import { add, diff, work, validDate, type Calendar } from "./calendar.ts";
import type { Project, Item } from "./plan.ts";
export type Overhead = {
  id: string;
  name: string;
  owner: string;
  role?: string;
  scope: "project" | "phase" | "custom";
  phaseId?: string;
  from?: string;
  to?: string;
  mode: "rate" | "fixed" | "phases";
  rate?: number;
  days?: number;
  rates?: Record<string, number>;
};

export function phaseRate(input: Overhead, phaseId: string): number {
  const { rates } = input;
  return rates && Object.hasOwn(rates, phaseId) ? rates[phaseId] : 0;
}

export function phaseRanges(project: Project) {
  const stages = [...(project.phases ?? [])].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  return stages.map((stage, i) => ({
    ...stage,
    from: stage.date,
    to: stages[i + 1] ? add(stages[i + 1].date, -1) : project.to,
  }));
}

export function overheadRange(
  input: Overhead,
  project: Project,
  ranges?: ReturnType<typeof phaseRanges>,
) {
  if (input.scope === "custom")
    return { from: input.from ?? "", to: input.to ?? "" };
  if (input.scope === "phase") {
    const phase = (ranges ?? phaseRanges(project)).find(
      (p) => p.id === input.phaseId,
    );
    return { from: phase?.from ?? "", to: phase?.to ?? "" };
  }
  return { from: project.from, to: project.to };
}

function workDates(from: string, to: string, calendar: Calendar) {
  const dates: string[] = [];
  if (validDate(from) && validDate(to) && diff(to, from) <= 3653) {
    for (let d = from; d <= to; d = add(d, 1)) {
      if (work(d, calendar)) dates.push(d);
      if (d === to) break;
    }
  }
  return dates;
}

// Share the calendar only within this calculation. Each entry keeps its
// own curve, including zero days before and between active phases.
export function overheadItems(
  project: Project,
  calendar: Calendar,
  inputs = project.overheads ?? [],
) {
  let ranges: ReturnType<typeof phaseRanges> | undefined;
  let projectDates: string[] | undefined;
  return inputs.map((input) => {
    if (input.mode === "phases" || input.scope === "phase")
      ranges ??= phaseRanges(project);
    const { from, to } = overheadRange(input, project, ranges);
    const dates =
      input.scope === "project"
        ? (projectDates ??= workDates(from, to, calendar))
        : workDates(from, to, calendar);
    return reservation(
      input,
      project,
      dates,
      input.mode === "phases" ? ranges! : [],
    );
  });
}

export function overheadItem(
  input: Overhead,
  project: Project,
  calendar: Calendar,
): Item {
  return overheadItems(project, calendar, [input])[0];
}

// This reservation is derived, never stored as a task or selectable for re-planning.
function reservation(
  input: Overhead,
  project: Project,
  dates: string[],
  phases: ReturnType<typeof phaseRanges>,
): Item {
  let phase = -1;
  let total = 0;
  const fixed = Math.round((input.days ?? 0) * 100);
  const timeline = dates.map((day, i) => {
    while (phase + 1 < phases.length && phases[phase + 1].date <= day) phase++;
    // Round cumulative quotas so hundredths are spread across the interval.
    const cents =
      input.mode === "fixed"
        ? Math.round((fixed * (i + 1)) / dates.length) - total
        : Math.round(
            100 *
              (input.mode === "phases"
                ? phase >= 0
                  ? phaseRate(input, phases[phase].id)
                  : 0
                : (input.rate ?? 0)),
          );
    total += cents;
    return { day, load: cents / 100 };
  });
  const slots = timeline.filter((s) => s.load > 0);
  const start = dates[0] ?? "";
  return {
    overhead: input,
    release: "",
    repairSlots: [],
    project,
    feature: { id: "", name: "公共投入", tasks: [], color: 5 },
    task: {
      id: input.id,
      name: input.name,
      owner: input.owner,
      role: input.role,
      rate: input.rate ?? 1,
      start,
      locked: true,
      days: input.mode === "fixed" ? fixed / 100 : total / 100,
    },
    slots,
    timeline,
    start,
    end: dates.at(-1) ?? "",
    variable: timeline.some((s) => s.load !== timeline[0].load),
  };
}
