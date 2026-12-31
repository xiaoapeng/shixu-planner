import {
  allocate,
  analyze,
  capacity,
  diff,
  key,
  MAX_WORKDAYS,
  phaseLimitError,
  savedPhaseLimit,
  schedule,
  shiftWorkingDays,
  trimProfile,
  workingDays,
  work,
  type Data,
  type Person,
  type PhaseLimit,
  type Task,
} from "./plan.ts";
import {
  developmentCents,
  minimumTail,
  repairSearch,
  reserved,
} from "./delivery.ts";
import { matchesRole, normalized } from "./staffing.ts";

type Match = {
  owner: string;
  profile: Task["profile"];
  result: ReturnType<typeof schedule>;
  reason: string;
  warnings: string[];
};

const cents = (value: number) => Math.round(value * 100);

// Only used to rule out impossible matches. Parallel repair has its lowest
// possible peak when every testing day is a workday.
function requiredPeak(task: Task) {
  const d = task.delivery;
  if (!d?.repair) return 0;
  if (d.strategy === "custom") return cents(Math.max(...(d.profile ?? [0])));
  if (d.strategy === "after") return cents(Math.min(d.repair, task.rate));
  return Math.ceil(cents(d.repair) / Math.max(d.testDays, minimumTail(task)));
}

// One private reservation ledger per preview. Existing assignments (including
// overheads and released reservations) are interpreted by the normal report.
export function batchCapacity(data: Data, memberIds: readonly string[]) {
  const { calendar } = data;
  const candidates = new Set(memberIds);
  // Only these people's cells are queried. Keep every dependency and
  // candidate booking, but avoid expanding other people's yearly overheads
  // into daily slots on every trial. Never modify the returned plan.
  const projects = data.projects.map((project) => {
    if (!project.overheads?.length) return project;
    const overheads = project.overheads.filter((o) => candidates.has(o.owner));
    return overheads.length === project.overheads.length
      ? project
      : { ...project, overheads };
  });
  const model = analyze({ ...data, projects });
  const { people, cells } = model;
  function candidate(person: Person) {
    const skills = new Map(
      person.skills?.map((skill) => [normalized(skill.name), skill.level]),
    );
    const claims = new Map<string, number>();
    // Optimistic capacity bound only. Treat every day in a temporary
    // increase as a workday so a makeup day can never be ruled out.
    const normal = cents(person.rate);
    const bonus = person.windows.reduce(
      (total, w) =>
        total + (diff(w.to, w.from) + 1) * Math.max(0, cents(w.rate) - normal),
      0,
    );
    const free = (day: string) =>
      Math.max(
        0,
        cents(capacity(person, day)) -
          cents(cells.get(key(person.id, day))?.used ?? 0) -
          (claims.get(day) ?? 0),
      ) / 100;
    // Capacity only decreases during a preview. Skip already exhausted days
    // when placing independent items with the same earliest starting date.
    const cursor = new Map<string, string>();
    const windows = person.windows
      .filter((w) => w.rate)
      .sort((a, b) => a.from.localeCompare(b.from));
    const last = person.rate ? "2099-12-31" : (windows.at(-1)?.to ?? "");
    function first(from: string, before?: string) {
      let start = cursor.get(from) ?? from;
      if (!start || (before && start >= before)) return "";
      if (!person.rate) {
        const next = windows.find((w) => w.to >= start);
        if (!next) return "";
        if (start < next.from) start = next.from;
      }
      for (const day of workingDays(start, calendar, Infinity)) {
        if (day > last) break;
        if (before && day >= before) return "";
        if (free(day)) {
          cursor.set(from, day);
          return day;
        }
      }
      cursor.set(from, "");
      return "";
    }
    return { person, skills, normal, bonus, claims, free, first, last };
  }
  const ids = [...candidates];
  const members = ids.flatMap((id) => {
    const person = people.get(id);
    return person ? [candidate(person)] : [];
  });

  return (
    task: Task,
    base: string,
    opening: string,
    closing: string,
    fixed?: ReturnType<typeof schedule>,
    // An explicit null means the caller's graph already checked the lineage.
    deadline: PhaseLimit | null | undefined = savedPhaseLimit(
      task,
      model,
      calendar,
    ),
  ): Match | { blocked: string; capacityConflict?: true } => {
    if (!members.length || members.length !== ids.length)
      return { blocked: "候选成员无效，请重新选择成员。" };
    const requirements = task.skills ?? [];
    const candidates = members.flatMap((member) => {
      let proficiency = 0;
      for (const skill of requirements) {
        const level = member.skills.get(normalized(skill.name)) ?? 0;
        if (level < skill.level) return [];
        proficiency += level;
      }
      const role = matchesRole(task.role, member.person.role);
      return [{ member, role, proficiency }];
    });
    if (!candidates.length)
      return {
        blocked:
          "所选成员均未满足技能要求：" +
          requirements.map((s) => s.name + " " + s.level + " 级").join("、") +
          "。请调整候选成员。",
      };

    // Evaluate stronger tie-breaks first. Equal dates retain the earlier
    // candidate, with the user's selection order as the final tie-break.
    candidates.sort(
      (a, b) =>
        Number(b.role) - Number(a.role) || b.proficiency - a.proficiency,
    );
    function reserve(
      { member, role }: (typeof candidates)[number],
      result: Match["result"],
      profile: Match["profile"],
      reason: string,
    ): Match | { blocked: string } {
      // The selected fit is the earliest complete delivery. A late fit
      // must not consume any of the next task's available capacity.
      if (deadline && result.end > deadline.date)
        return { blocked: phaseLimitError(deadline, result.end) };
      for (const { day, load } of result.slots) {
        if (!reserved(task, result.release, day)) continue;
        member.claims.set(day, (member.claims.get(day) ?? 0) + cents(load));
      }
      const warnings: string[] = [];
      if (!role)
        warnings.push(
          "所选负责人的角色与所需角色「" + task.role + "」不同，请核对。",
        );
      if (!fixed && task.profile?.length)
        warnings.push("将按可用人力重新分配开发阶段的逐日投入，总工作量不变。");
      return { owner: member.person.id, profile, result, reason, warnings };
    }
    if (fixed) {
      // Check the complete saved curve, including repairs, before claiming
      // anything. A partial fit must leave capacity for later candidates.
      const slots = fixed.slots.filter(({ day }) =>
        reserved(task, fixed.release, day),
      );
      let conflict = "";
      for (const candidate of candidates) {
        const failed = slots.find(
          ({ day, load }) => load > candidate.member.free(day),
        );
        if (!failed)
          return reserve(
            candidate,
            fixed,
            task.profile?.slice(),
            "保留原排期和逐日投入，仅补充负责人",
          );
        if (!conflict || failed.day < conflict) conflict = failed.day;
      }
      return {
        capacityConflict: true,
        blocked:
          "没有候选成员能完整承接原排期，最早的人力冲突出现在 " +
          conflict +
          "。请调整候选成员或核对原排期。",
      };
    }
    const from = opening > base ? opening : base;
    const distant = closing && diff(closing, from) >= MAX_WORKDAYS;
    const anchors = new Map<string, string>();
    const needed = developmentCents(task);
    const daily = cents(task.rate);
    const peak = requiredPeak(task);
    let peakPossible = !peak;
    const ideal = schedule(
      { ...task, start: from, profile: undefined },
      calendar,
    ).end;
    let best:
      | {
          candidate: (typeof candidates)[number];
          start: string;
          fit: NonNullable<ReturnType<typeof allocate>>;
        }
      | undefined;
    for (const candidate of candidates) {
      const { member } = candidate;
      if (
        member.normal < peak &&
        !member.person.windows.some(
          (w) => w.to >= from && cents(w.rate) >= peak,
        )
      )
        continue;
      peakPossible = true;
      if (
        Math.min(
          member.normal * MAX_WORKDAYS + member.bonus,
          daily * MAX_WORKDAYS,
        ) < needed
      )
        continue;
      let anchor = from;
      if (distant) {
        // The workday cap starts at the first booking. A single-stage task
        // must have capacity on its last day, but testing can end on a holiday.
        const end = task.delivery
          ? closing
          : member.first(closing, best?.fit.end);
        if (!end) continue;
        const earliest =
          anchors.get(end) ??
          shiftWorkingDays(
            end,
            Number(work(end, calendar)) - MAX_WORKDAYS,
            calendar,
          );
        anchors.set(end, earliest);
        if (earliest > anchor) anchor = earliest;
      }
      let start = member.first(anchor, best?.fit.end);
      if (!start) continue;
      const place = (date: string) =>
        allocate(
          { ...task, start: date },
          calendar,
          member.free,
          undefined,
          closing,
        );
      let fit = place(start);
      if (!fit) {
        // The cap limits the task's span, not how long it may wait to start.
        // Scan once, keeping the shortest suffix with enough development
        // capacity. A longer suffix cannot leave more room for the repair tail.
        const forecast = task.delivery
          ? repairSearch(
              task,
              workingDays(start, calendar, Infinity),
              Infinity,
              member.free,
            )
          : null;
        const dates: string[] = [];
        const loads: number[] = [];
        let left = 0,
          sum = 0;
        for (const day of workingDays(start, calendar, Infinity)) {
          if (day > member.last || (best && day >= best.fit.end)) break;
          const load = Math.min(daily, cents(member.free(day)));
          dates.push(day);
          loads.push(load);
          sum += load;
          while (
            dates.length - left > MAX_WORKDAYS ||
            sum - loads[left] >= needed
          )
            sum -= loads[left++];
          if (!load || sum < needed || !left) continue;
          const remaining = MAX_WORKDAYS - (dates.length - left);
          const end = forecast ? forecast(dates.length - 1, remaining) : day;
          if (!end || end < closing) continue;
          start = dates[left];
          fit = place(start);
          break;
        }
      }
      if (!fit || (best && fit.end >= best.fit.end)) continue;
      best = { candidate, start, fit };
      if (fit.end === ideal || fit.end === closing) break;
    }
    if (!peakPossible)
      return {
        blocked:
          "符合技能要求的成员无法满足修复所需的单日投入（至少 " +
          peak / 100 +
          " 人日）。请调整候选成员或修复安排。",
      };
    if (!best)
      return {
        blocked:
          "所选成员的可用人力无法满足" +
          (task.delivery ? "开发与修复投入" : "任务投入") +
          "要求。请调整候选成员或核对排期上限（3600 个工作日，最晚 2099-12-31）。",
      };

    const { member } = best.candidate;
    const owner = member.person.id;
    const draft = {
      ...task,
      owner,
      start: best.start,
      profile: best.fit.profile,
    };
    let result = schedule(draft, calendar);
    // A finish gate or an occupied repair day can force leading zeroes.
    // Anchor a new assignment on its first real contribution.
    const first = result.slots[0]?.day;
    if (first && first !== result.start) {
      const skip = result.timeline.findIndex((s) => s.load > 0);
      draft.start = first;
      draft.profile = trimProfile(draft.profile?.slice(skip) ?? []);
      result = schedule(draft, calendar);
    }
    if (
      !first ||
      result.end !== best.fit.end ||
      result.slots.some((slot) => slot.load > member.free(slot.day))
    )
      return { blocked: "无法核对任务投入和交付日期，请调整排期。" };
    return reserve(
      best.candidate,
      result,
      draft.profile,
      first > from
        ? "结合工作日历和可用人力，首次投入为 " + first
        : "已核对全组及本批次已分配的投入",
    );
  };
}
