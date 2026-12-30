import {
  MAX_WORKDAYS,
  add,
  availability,
  frozenProposal,
  phaseLimitLabel,
  trimProfile,
  validDate,
  workingDays,
  type Data,
  type Model,
  type Project,
  type Task,
} from "./plan.ts";
import { developmentCents, repairSearch } from "./delivery.ts";
import { groupRisks, draftRisk } from "./dependencies.ts";

type Options = {
  today: string;
  from: string;
  target: string;
  releaseTarget?: string;
  continuous?: boolean;
  parent?: string;
};

const cents = (n: number) => Math.round(n * 100);
export const normalized = (name: string) => name.trim().toLowerCase();

export function matchesRole(required: string | undefined, role: string) {
  return !required || normalized(role ?? "") === normalized(required);
}

export function criticalTasks(data: Data) {
  const ids = new Set<string>();
  for (const [id, risk] of groupRisks(data))
    if (risk.status === "关键") ids.add(id);
  return ids;
}

type Offer = {
  start: string;
  end: string;
  release?: string;
  patch: Pick<Task, "owner" | "start" | "profile">;
};

export function recommend(
  data: Data,
  model: Model,
  project: Project,
  task: Task,
  { today, from, target, releaseTarget, continuous, parent }: Options,
  critical?: ReadonlySet<string>,
) {
  const { calendar } = data;
  const original = model.items.get(task.id);
  const frozenThrough = [add(today, -1), project.freezeUntil ?? ""].sort()[1];
  const frozen = original?.task.owner
    ? original.timeline.filter((s) => s.day <= frozenThrough)
    : [];
  const fixed = frozen.some((s) => s.load > 0) ? frozen : [];
  const reserved = fixed.reduce((n, s) => n + cents(s.load), 0);
  const need = developmentCents(task) - reserved;
  const total = cents(task.days) - reserved;
  const rate = cents(task.rate);
  let blocked = "";
  if (original?.overhead) blocked = "公共投入不能在此调整。";
  else if (frozenProposal(original))
    blocked = "待分配工作已有投入落在冻结期内，请先单独调整项目冻结期。";
  else if (task.mode) blocked = "仅有明确工作量的投入项可匹配人选。";
  else if (task.locked || original?.task.locked) blocked = "任务已锁定。";
  else if (task.actual || original?.task.actual)
    blocked = "已完成任务保留原排期。";
  else if (
    task.delivery?.actual ||
    original?.task.delivery?.actual ||
    (original?.release &&
      original.task.owner &&
      original.release <= frozenThrough)
  )
    blocked = "开发已准出或原开发投入已受保护，请单独核对修复预留。";
  else if (!validDate(from) || !validDate(target))
    blocked = "请选择起算日和目标交期。";
  else if (!(task.days >= 0.01 && task.rate >= 0.01 && task.rate <= 1))
    blocked = "请先填写工作量和每日投入。";
  else if (need <= 0) blocked = "冻结投入已覆盖全部工作量。";
  const risk = blocked ? undefined : draftRisk(data, project, task, parent);
  const deadline = risk?.deadlines[0];
  if (deadline && deadline.date < target) target = deadline.date;
  const release = risk ? risk.minStart : null;
  const finish = risk?.minFinish || "";
  if (!blocked && (!risk || risk.earliest === null))
    blocked = "前置任务排期不完整或依赖关系无效，无法确定开工日。";
  if (!blocked && deadline && finish > deadline.date)
    blocked =
      phaseLimitLabel(deadline) +
      "，前置依赖要求最早 " +
      finish +
      " 交付。请核对依赖或阶段设置。";
  if (!blocked && finish > target)
    blocked = "前置约束要求最早 " + finish + " 完成，请调整目标日。";
  if (release && fixed.some((s) => s.load > 0 && s.day < release))
    blocked = "受保护的投入早于前置允许开工日，请先核对依赖。";
  const first = [from, add(frozenThrough, 1), release || ""].sort().at(-1)!;
  if (!blocked && deadline && first > deadline.date)
    blocked =
      phaseLimitLabel(deadline) +
      "，最早可投入日期为 " +
      first +
      "。请核对起算日或前置依赖。";
  const dates: string[] = [];
  // Share a lazy calendar across people. A new assignment may wait for
  // capacity, whereas a frozen profile must keep its original day indices.
  const days = workingDays(
    fixed.length ? original!.task.start : first,
    calendar,
    fixed.length ? MAX_WORKDAYS : Infinity,
  );
  function dayAt(index: number) {
    while (dates.length <= index) {
      const next = days.next();
      if (next.done || (deadline && next.value > deadline.date)) return;
      if (next.value > frozenThrough) dates.push(next.value);
    }
    return dates[index];
  }
  function* forecastDates() {
    for (let i = 0; ; i++) {
      const day = dayAt(i);
      if (!day) return;
      yield day;
    }
  }
  if (!blocked) {
    for (const day of forecastDates()) {
      if (day >= target && day >= first) break;
    }
    if (!dates.length || dates.at(-1)! < first)
      blocked =
        deadline && !fixed.length
          ? phaseLimitLabel(deadline) +
            "，从 " +
            first +
            " 到截止日没有工作日。请核对工作日历或调整阶段范围。"
          : "超出 3600 个工作日或 2099 年的排期范围，请调整起算日或目标日。";
  }
  const start = dates.findIndex((day) => day >= first);
  const stop = dates.findLastIndex((day) => day <= target);
  const keys = !blocked ? (critical ?? criticalTasks(data)) : new Set<string>();
  const candidates = (blocked ? [] : data.people)
    .filter((person) => !fixed.length || original?.task.owner === person.id)
    .map((person) => {
      const draft = { ...task, owner: person.id };
      const skills = new Map(
        person.skills?.map((s) => [normalized(s.name), s.level]),
      );
      const required = task.skills ?? [];
      const level = (name: string) => skills.get(normalized(name)) ?? 0;
      const missing = required.filter((s) => level(s.name) < s.level);
      const proficiency = required.reduce((sum, s) => sum + level(s.name), 0);
      const projects = new Set<string>();
      let keyLoad = 0,
        unavailable = 0,
        busy = 0;
      const free: number[] = [];
      let available = 0;
      const length = Math.ceil(need / rate);
      let run = 0,
        sum = 0,
        earliestBegin = start,
        earliestEnd = -1,
        latestEnd = -1;
      const deadlines = new Map<number, string>();
      const forecast = task.delivery
        ? repairSearch(
            task,
            forecastDates(),
            MAX_WORKDAYS - fixed.length,
            (date) => availability(draft, model, date).free,
          )
        : null;
      const last = person.rate
        ? "2099-12-31"
        : person.windows.reduce(
            (end, w) => (w.rate && w.to > end ? w.to : end),
            "",
          );
      let firstFree = start;
      let shortest = start,
        suffix = 0;
      for (let i = start; ; i++) {
        const day = dayAt(i);
        if (!day || (i > stop && day > last)) break;
        const a = availability(draft, model, day);
        const value = Math.min(rate, cents(a.free));
        free[i] = value;
        if (i <= stop) {
          if (!a.limit) unavailable++;
          else if (value < rate) busy++;
          for (const { item, load } of a.others) {
            projects.add(item.project.id);
            if (keys.has(item.task.id)) keyLoad += cents(load);
          }
        }
        // A continuous run needs full-rate days except its final remainder.
        const windowStart = Math.max(start, i + 1 - MAX_WORKDAYS);
        sum = continuous ? run * rate + value : sum + value;
        if (!continuous && windowStart > start) sum -= free[windowStart - 1];
        if (forecast && !continuous && !fixed.length) {
          // Keep the shortest suffix with enough development capacity.
          // Each day enters and leaves once, even across long outages.
          suffix += value;
          while (shortest < windowStart || suffix - free[shortest] >= need)
            suffix -= free[shortest++];
        }
        run = value === rate ? Math.min(run + 1, MAX_WORKDAYS - 1) : 0;
        firstFree = Math.max(firstFree, windowStart);
        while (firstFree <= i && !free[firstFree]) firstFree++;
        if (i <= stop) available = Math.max(available, sum);
        if (
          (task.delivery || day >= finish) &&
          value > 0 &&
          sum >= need &&
          (!continuous || value >= need - (length - 1) * rate)
        ) {
          // The candidate is a development end. Confirm the entire
          // downstream reservation before advertising a delivery date.
          let begin = continuous ? i - length + 1 : firstFree;
          const remaining =
            MAX_WORKDAYS - fixed.length - (i + 1 - (fixed.length ? 0 : begin));
          let due = forecast ? forecast(i, remaining) : day;
          if (!due && forecast && shortest > begin) {
            // A later start can leave room for testing and repair within
            // the same span. Check the shortest possible development run.
            begin = shortest;
            due = forecast(i, MAX_WORKDAYS - (i + 1 - begin));
          }
          if (due && due >= finish && (!deadline || due <= deadline.date)) {
            deadlines.set(i, due);
            if (earliestEnd === -1) {
              earliestEnd = i;
              earliestBegin = begin;
            }
            if (
              due <= target &&
              (!task.delivery || !releaseTarget || day <= releaseTarget)
            )
              latestEnd = i;
          }
        }
        if (i >= stop && (earliestEnd >= 0 || missing.length)) break;
      }
      function offer(backwards: boolean): Offer | null {
        let end = backwards ? latestEnd : earliestEnd;
        if (missing.length || end < 0) return null;
        let begin = continuous ? end - length + 1 : earliestBegin;
        let left = need;
        const values: number[] = [];
        if ((backwards || (finish && dates[end] === finish)) && !continuous) {
          while (!free[end]) end--;
          for (let i = end; left > 0; i--) {
            begin = i;
            const load = Math.min(left, free[i]);
            values[i] = load;
            left -= load;
          }
        } else {
          while (!free[begin]) begin++;
          if (!continuous && (finish || task.delivery)) {
            const tail = Math.min(left, free[end]);
            values[end] = tail;
            left -= tail;
          }
          for (let i = begin; i <= end; i++) {
            if (!continuous && (finish || task.delivery) && i === end) break;
            const load = Math.min(left, free[i]);
            values[i] = load;
            left -= load;
          }
          while (begin < end && !values[begin]) begin++;
        }
        const profile: (number | null)[] = fixed.map((s) => s.load);
        for (let i = fixed.length ? 0 : begin; i <= end; i++) {
          const load = values[i] ?? 0;
          profile.push(load === rate || i === end ? null : load / 100);
        }
        return {
          start: dates[begin],
          end: deadlines.get(end)!,
          ...(task.delivery ? { release: dates[end] } : {}),
          patch: {
            owner: person.id,
            start: fixed.length ? original!.task.start : dates[begin],
            profile: trimProfile(profile),
          },
        };
      }
      if (task.delivery && latestEnd >= 0)
        available = Math.max(available, total);
      return {
        person,
        roleMatch: matchesRole(task.role, person.role),
        missing,
        proficiency,
        projects: projects.size,
        keyLoad: keyLoad / 100,
        unavailable,
        busy,
        available: available / 100,
        gap: Math.max(0, total - (missing.length ? 0 : available)) / 100,
        earliest: offer(false),
        latest: offer(true),
      };
    });
  candidates.sort(
    (a, b) =>
      Number(!!b.latest) - Number(!!a.latest) ||
      a.missing.length - b.missing.length ||
      a.gap - b.gap ||
      Number(b.roleMatch) - Number(a.roleMatch) ||
      b.proficiency - a.proficiency ||
      a.keyLoad - b.keyLoad ||
      a.projects - b.projects ||
      b.available - a.available,
  );
  return {
    blocked,
    deadline,
    target,
    first,
    release,
    finish,
    frozenThrough,
    fixed: reserved / 100,
    remaining: total / 100,
    candidates,
  };
}
