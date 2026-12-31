import {
  add,
  containers,
  diff,
  duration,
  MAX_WORKDAYS,
  phaseLimitError,
  schedule,
  validDate,
  work,
  type Calendar,
  type Data,
  type Project,
  type Task,
} from "./plan.ts";
import { batchCapacity } from "./batchCapacity.ts";
import { indexTree } from "./tree.ts";
import { minimumTail } from "./delivery.ts";
import { milestoneCaptions } from "./names.ts";
import { dependencyDateWalker } from "./dependencies.ts";
import {
  dependencyGraph,
  dependencyNames,
  draftProjects,
  type Rule,
} from "./relations.ts";

export type DateProposal = {
  id: string;
  name: string;
  start: string;
  end: string;
  missingIds?: string[];
  owner?: string;
  fixed?: true;
  profile?: Task["profile"];
  release?: string;
  reason: string;
  blocked: string;
  warnings: string[];
};

type Options = { today: string; from: string };

// The earliest calendar date precedes working-day and availability checks.
// A manually requested date stays in the draft even if it is too early.
export function planningWindow(project: Project, { today, from }: Options) {
  const thaw = project.freezeUntil ? add(project.freezeUntil, 1) : "";
  return { base: [today, from, project.from, thaw].sort().at(-1)!, thaw };
}

function stop(task: Task, blocked: string): DateProposal {
  return {
    id: task.id,
    name: task.name,
    start: "",
    end: "",
    blocked,
    reason: "",
    warnings: [],
  };
}

function guard(
  task: Task,
  original: Task | undefined,
  project: Project,
  calendar: Calendar,
  today: string,
  fixed?: ReturnType<typeof schedule>,
) {
  if (task.actual || original?.actual) return "已完成，保留原排期";
  if (task.delivery?.actual || original?.delivery?.actual)
    return "已开发准出，请单独核对修复安排";
  if (task.locked || original?.locked) return "已锁定，请先解锁并保存";
  if (task.mode === "unknown") return "待估算，请先补充工作量";
  if (task.mode) return "事件或等待请直接指定日期";
  if (task.owner) return "已指定负责人，请按成员可用人力排期";
  if (!(
    task.days >= 0.01 &&
    task.days <= 3000 &&
    task.rate >= 0.01 &&
    task.rate <= 1
  ))
    return "请核对工作量和每日投入";
  if (original?.start) {
    const first = (fixed ?? schedule(original, calendar)).slots[0]?.day;
    if (first && project.freezeUntil && first <= project.freezeUntil)
      return "原排期在冻结期内，无法调整";
    if (first && (original.owner || fixed) && first < today)
      return "已有历史投入，保留原排期";
  }
  return "";
}

// Near the workday limit a calendar-day test can fit across a weekend,
// fail on the next anchor, then fit again. Filter those holes before the
// monotone search. Build the workday index once per batch, only if needed.
function cappedAnchors(
  task: Task,
  cal: Calendar,
  base: string,
  origin: string,
  upper: string,
  dates: string[],
) {
  const d = task.delivery;
  if (d?.unit !== "calendar") return;
  const minimum = duration(task);
  const development = minimum - minimumTail(task);
  // Sequential repairs need a separate reserve. Parallel/custom repairs
  // share the same tail with the test window.
  const budget =
    MAX_WORKDAYS - (d.strategy === "after" ? minimum : development);
  if (budget >= d.testDays) return;
  if (minimum > MAX_WORKDAYS || development < 1) return [];
  if (!dates.length)
    for (let day = base; day <= "2099-12-31"; day = add(day, 1))
      if (work(day, cal)) dates.push(day);
  const starts: string[] = [];
  for (let i = 0; i + development <= dates.length; i++) {
    if (dates[i] < origin) continue;
    const release = dates[i + development - 1];
    const overBudget = dates[i + development + budget];
    if (overBudget && diff(overBudget, release) <= d.testDays) continue;
    starts.push(dates[i]);
    if (dates[i] >= upper) break;
  }
  return starts;
}

// An anchor can precede the first actual effort (leading zeroes). Calendar-day
// testing can also finish on a weekend. Evaluate with the normal scheduler
// rather than converting either constraint to a fixed-duration estimate.
function firstFit(
  task: Task,
  cal: Calendar,
  base: string,
  opening: string,
  closing: string,
  dates: string[],
) {
  const origin = task.profile?.[0] === 0 || opening < base ? base : opening;
  const at = (date: string) => schedule({ ...task, start: date }, cal);
  const fits = (plan: ReturnType<typeof schedule>) =>
    !!plan.end && (plan.slots[0]?.day ?? "") >= opening && plan.end >= closing;
  const initial = at(origin);
  if (fits(initial)) return initial;
  const upper = closing > opening ? closing : opening;
  const anchors = cappedAnchors(task, cal, base, origin, upper, dates);
  if (!anchors && !initial.end) return;
  const dateAt = (i: number) => (anchors ? anchors[i] : add(origin, i));
  // With the curve fixed, both first effort and delivery are nondecreasing
  // in the anchor. Beyond the calendar boundary the result has no end.
  let low = anchors ? 0 : 1,
    high = anchors ? anchors.length - 1 : diff(upper, origin);
  if (low > high) return;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const plan = at(dateAt(mid));
    if (!plan.end || fits(plan)) high = mid;
    else low = mid + 1;
  }
  const plan = at(dateAt(low));
  return fits(plan) ? plan : undefined;
}

function explain(rule: Rule, date: string, sourceName: (rule: Rule) => string) {
  const { source, type, lag } = rule;
  const event =
    type[0] === "S"
      ? "开始"
      : rule.gate === "release"
        ? "开发准出"
        : source.phase
          ? "结束"
          : "完成";
  const days = lag + Number(type === "FS");
  const wait = days ? "后的第 " + days + " 个工作日" : "当天";
  return (
    "「" +
    sourceName(rule) +
    "」" +
    event +
    wait +
    "，" +
    (type[1] === "S" ? "开工" : "交付") +
    "不早于 " +
    date
  );
}

function planningSequence(
  projects: Project[],
  project: Project,
  calendar: Calendar,
  priority?: readonly string[],
) {
  const graph = dependencyGraph(projects, priority);
  // All batches in one sequence schedule tasks from the same project.
  let captions: ReturnType<typeof milestoneCaptions> | undefined;
  const name = dependencyNames(graph);
  return {
    graph,
    advance: dependencyDateWalker(graph, calendar),
    markName(id: string) {
      return (captions ??= milestoneCaptions(project.marks)).get(id)!.short;
    },
    sourceName({ source }: Rule) {
      return name(source, source.project.id !== project.id);
    },
  };
}

function plan(
  projects: Project[],
  project: Project,
  calendar: Calendar,
  tasks: Task[],
  { today, from }: Options,
  {
    original,
    match,
    priority,
    refitScheduled,
    sequence,
  }: {
    original?: Task;
    match?: ReturnType<typeof batchCapacity>;
    priority?: readonly string[];
    refitScheduled?: boolean;
    sequence?: ReturnType<typeof planningSequence>;
  },
): DateProposal[] {
  if (!tasks.length) return [];
  const fail = (message: string) => tasks.map((t) => stop(t, message));
  if (
    !validDate(today) ||
    !validDate(from) ||
    !validDate(project.from) ||
    !validDate(project.to) ||
    (project.freezeUntil && !validDate(project.freezeUntil))
  )
    return fail("请检查起算日与项目日期");
  const { base, thaw } = planningWindow(project, { today, from });
  if (!validDate(base)) return fail("冻结期后已超出可排日期范围");
  const targets = new Set(tasks);
  const proposals: DateProposal[] = [];
  const dates: string[] = [];
  const { graph, advance, markName, sourceName } =
    sequence ?? planningSequence(projects, project, calendar, priority);
  const through = sequence ? tasks.at(-1)!.id : undefined;
  const refitted = refitScheduled ? new Set<Task>() : undefined;
  advance(through, (task, limits) => {
    if (!targets.has(task)) return;
    // Only explicitly selected batch items can be assigned in place.
    // A blocked item still supplies its saved dates to downstream work.
    let fixed = priority && task.start ? schedule(task, calendar) : undefined;
    let earliest = base;
    const blocked = guard(
      task,
      fixed ? task : original,
      project,
      calendar,
      today,
      fixed,
    );
    if (blocked) {
      proposals.push(stop(task, blocked));
      return;
    }
    if (fixed && !match) {
      proposals.push(stop(task, "请选择候选成员以补充负责人，原排期保持不变"));
      return;
    }
    if (limits.unknown) {
      const { rule, event } = limits.unknown;
      const row = stop(
        task,
        "前置「" +
          sourceName(rule) +
          "」" +
          (event ? "推算后超出日期范围" : "日期待定，请先为前置项安排日期"),
      );
      if (priority && !event && rule.source.project.id === project.id) {
        const missing = rule.source.leaves.filter(
          (t) =>
            !targets.has(t) &&
            !t.owner &&
            !t.start &&
            !guard(t, undefined, project, calendar, today),
        );
        if (missing.length) row.missingIds = missing.map((t) => t.id);
      }
      proposals.push(row);
      return;
    }
    if (fixed) {
      const first = fixed.slots[0]?.day;
      if (!first || !fixed.end) {
        proposals.push(stop(task, "无法核对原排期，请检查投入曲线和日期范围"));
        return;
      }
      // A delay in the selected work can move a successor. It must not
      // authorize auto-correction of unrelated, pre-existing conflicts.
      const start = first < limits.start && limits.opening;
      const finish = fixed.end < limits.finish && limits.closing;
      const violation =
        (start || finish) &&
        [start, finish].find(
          (constraint) =>
            constraint &&
            (!refitted?.size ||
              !constraint.rule.source.leaves.some((t) => refitted.has(t))),
        );
      if (violation) {
        proposals.push(
          stop(
            task,
            "原排期不满足前置依赖。" +
              explain(violation.rule, violation.date, sourceName) +
              "。请先核对排期。",
          ),
        );
        return;
      }
      // A predecessor in this same selection may have been delayed by
      // refitting. Never pull a successor ahead of its first saved effort.
      if (first > earliest) earliest = first;
      if (start || finish) fixed = undefined;
    }
    const deadline = graph.deadlines(task.id, calendar)[0];
    const reserve = () =>
      match?.(
        task,
        earliest,
        limits.start,
        limits.finish,
        fixed,
        deadline ?? null,
      );
    let assignment = reserve();
    // A failed fixed reservation consumes no capacity. Reuse the same
    // ledger so all previously accepted bookings are counted exactly once.
    if (
      fixed &&
      refitScheduled &&
      assignment &&
      "capacityConflict" in assignment &&
      assignment.capacityConflict
    ) {
      fixed = undefined;
      assignment = reserve();
    }
    if (assignment && "blocked" in assignment) {
      proposals.push(stop(task, assignment.blocked));
      return;
    }
    const result = assignment
      ? assignment.result
      : firstFit(task, calendar, base, limits.start, limits.finish, dates);
    if (!result?.end) {
      proposals.push(
        stop(
          task,
          "无法完成排期，请核对投入曲线、3600 个工作日的工期上限和 2099 年的日期上限",
        ),
      );
      return;
    }
    if (deadline && result.end > deadline.date) {
      proposals.push(stop(task, phaseLimitError(deadline, result.end)));
      return;
    }
    if (task.start && !fixed) refitted?.add(task);
    const warnings: string[] = assignment?.warnings ?? [];
    if (result.end > project.to) warnings.push("晚于项目结束日 " + project.to);
    for (const mark of graph.milestones(task.id))
      if (result.end > mark.date)
        warnings.push("晚于里程碑「" + markName(mark.id) + "」" + mark.date);
    const reasons: string[] = [];
    if (limits.opening)
      reasons.push(explain(limits.opening.rule, limits.start, sourceName));
    if (limits.closing)
      reasons.push(explain(limits.closing.rule, limits.finish, sourceName));
    if (!fixed && base === thaw)
      reasons.push("冻结期结束后，最早可于 " + base + " 开始");
    else if (
      !fixed &&
      (!reasons.length ||
        base > from ||
        (base > limits.start && base > limits.finish))
    )
      reasons.push(
        (base === project.from
          ? "从项目开始日 "
          : base === today
            ? "从今天 "
            : "从起算日 ") +
          base +
          " 开始计算",
      );
    if (result.slots[0]?.day !== result.start)
      reasons.push("保留暂停日，首次投入 " + result.slots[0].day);
    if (assignment) reasons.push(assignment.reason);
    proposals.push({
      ...(assignment && {
        owner: assignment.owner,
        profile: assignment.profile,
      }),
      id: task.id,
      name: task.name,
      ...(fixed && { fixed: true }),
      start: fixed ? task.start : result.start,
      end: result.end,
      release: result.release || undefined,
      reason: reasons.join("。"),
      blocked: "",
      warnings,
    });
    return result;
  });
  return proposals.length === tasks.length
    ? proposals
    : fail("项目或执行项已变化，请重新打开");
}

// Each candidate owns a fresh ledger. The batches are disjoint slices of
// the studio's dependency-ordered leaves, all undated and already checked.
export function planPendingBatches(
  data: Data,
  project: Project,
  batches: Task[][],
  owner: string,
  today: string,
) {
  const priority = batches.flat().map((t) => t.id);
  const sequence = planningSequence(
    data.projects,
    project,
    data.calendar,
    priority,
  );
  const match = batchCapacity(data, [owner]);
  let index = 0;
  return (from: string) =>
    plan(
      data.projects,
      project,
      data.calendar,
      batches[index++],
      { today, from },
      { match, priority, sequence },
    );
}

export function proposeDate(
  data: Data,
  project: Project,
  task: Task,
  options: Options & { parent?: string },
): DateProposal {
  try {
    const original = containers(project)
      .flatMap((f) => f.tasks)
      .find((t) => t.id === task.id);
    const projects = draftProjects(
      data.projects,
      project,
      task,
      options.parent,
    );
    return plan(projects, project, data.calendar, [task], options, {
      original,
    })[0];
  } catch (e) {
    return stop(task, e instanceof Error ? e.message : "请核对依赖关系");
  }
}

function unassigned(
  project: Project,
  include: "pending" | "scheduled" | "both",
): Task[] {
  return indexTree(project).rows.flatMap(({ task }) => {
    if (!task || task.owner) return [];
    if (task.start)
      return include !== "pending" && !task.mode && !task.actual ? [task] : [];
    return include !== "scheduled" && (!task.mode || task.mode === "unknown")
      ? [task]
      : [];
  });
}

export function pendingTasks(project: Project): Task[] {
  return unassigned(project, "pending");
}

export function scheduledUnassignedTasks(project: Project): Task[] {
  return unassigned(project, "scheduled");
}

export function planUnassigned(
  data: Data,
  project: Project,
  options: Options & {
    ids?: readonly string[];
    members?: readonly string[];
    refitScheduled?: boolean;
  },
): DateProposal[] {
  // A view may pass a project copy enriched with display-only baseline fields.
  const current = data.projects.find((p) => p.id === project.id) ?? project;
  const candidates = unassigned(current, options.ids ? "both" : "pending");
  const byId = new Map(candidates.map((t) => [t.id, t]));
  const ids = options.ids && [...new Set(options.ids)];
  const tasks = ids ? ids.flatMap((id) => byId.get(id) ?? []) : candidates;
  try {
    if (!tasks.length) return [];
    const members = options.members;
    const people = new Set(data.people.map((p) => p.id));
    if (members?.some((id) => !people.has(id)))
      return tasks.map((t) => stop(t, "候选成员已变更，请重新选择成员"));
    const match = members?.length ? batchCapacity(data, members) : undefined;
    // Reserve existing dates first among ready items. Stable ordering
    // preserves the user's choice within each category.
    const priority =
      ids &&
      tasks
        .slice()
        .sort((a, b) => Number(!!b.start) - Number(!!a.start))
        .map((t) => t.id);
    return plan(data.projects, current, data.calendar, tasks, options, {
      match,
      priority,
      refitScheduled: options.refitScheduled,
    });
  } catch (e) {
    return tasks.map((task) =>
      stop(task, e instanceof Error ? e.message : "请核对依赖关系"),
    );
  }
}
