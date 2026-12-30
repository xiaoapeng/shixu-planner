import { planUnassigned } from "./autoSchedule.ts";
import {
  capacity,
  containers,
  diff,
  fmt,
  key,
  schedule,
  shiftWorkingDays,
  validDate,
  work,
  workdayDelta,
  workingDays,
  type Calendar,
  type Data,
  type Model,
  type Project,
  type Task,
} from "./plan.ts";
import { normalized } from "./staffing.ts";
import { fixedStudioDays } from "./studioCalendar.ts";
import {
  groupStudioTasks,
  markStudioFixed,
  normalizeStudio,
  studioTaskLabel,
} from "./studioOrder.ts";

// A preview only needs bookings for the current project's people and the
// candidate. Follow dependencies and phase deadlines in both directions from
// this project. The saved plan always uses the full group.
export function studioScope(data: Data, pid: string, candidate?: string): Data {
  if (data.projects.length <= 1) return data;
  const original = data.projects.find((p) => p.id === pid);
  if (!original) return data;
  const owners = new Set<string>();
  if (candidate) owners.add(candidate);
  for (const f of containers(original))
    for (const task of f.tasks) if (task.owner) owners.add(task.owner);
  for (const o of original.overheads ?? []) if (o.owner) owners.add(o.owner);
  const keep = new Set([original]);
  const shared = new Set<Project>();
  const byId = new Map<string, Project>();
  const references: [Project, string][] = [];
  for (const p of data.projects) {
    if (p.overheads?.some((o) => owners.has(o.owner))) shared.add(p);
    for (const phase of p.phases) byId.set(phase.id, p);
    for (const f of containers(p)) {
      for (const node of [f, ...f.tasks]) {
        if (node.id) byId.set(node.id, p);
        if (node.owner && owners.has(node.owner)) shared.add(p);
        if (node.phaseDeadline) references.push([p, node.phaseDeadline.id]);
        for (const pred of node.predecessors ?? [])
          references.push([p, pred.id]);
      }
    }
  }
  const neighbors = new Map(data.projects.map((p) => [p, new Set<Project>()]));
  for (const [target, id] of references) {
    const source = byId.get(id);
    if (!source) return data;
    if (source !== target) {
      neighbors.get(target)!.add(source);
      neighbors.get(source)!.add(target);
    }
  }
  // Set iteration also visits newly added projects, including indirect links.
  for (const p of keep)
    for (const linked of neighbors.get(p)!) keep.add(linked);
  // Outside this component, only the other projects' reservations
  // affect the preview. Apply the same owner filter to work and overheads.
  // Never save these preview-only projections.
  const projects: Project[] = [];
  for (const p of data.projects) {
    if (keep.has(p)) {
      projects.push(p);
      continue;
    }
    if (!shared.has(p)) continue;
    const charges = p.overheads?.filter((o) => owners.has(o.owner));
    const load =
      charges?.length === p.overheads?.length
        ? p
        : { ...p, overheads: charges };
    const tasks = containers(p).flatMap((f) => f.tasks);
    const booked = tasks.filter((t) => owners.has(t.owner));
    if (!neighbors.get(p)!.size && tasks.length - booked.length < 2) {
      projects.push(load);
      continue;
    }
    projects.push({
      ...load,
      studio: undefined,
      features: [],
      rootTasks: booked.map((t) => ({
        ...t,
        predecessors: undefined,
        phaseDeadline: undefined,
      })),
    });
  }
  return projects.length === data.projects.length &&
    projects.every((p, i) => p === data.projects[i])
    ? data
    : { ...data, projects };
}

/** Includes other projects, overheads and fixed tasks exactly once, like the load report. */
export function studioRemaining(
  model: Model,
  owner: string,
  day: string,
  calendar: Calendar,
) {
  const person = model.people.get(owner);
  if (!person || !validDate(day) || !work(day, calendar)) return 0;
  return fmt(
    capacity(person, day) - (model.cells.get(key(owner, day))?.used ?? 0),
  );
}

export function studioBlocked(
  task: Task,
  project: Project,
  calendar: Calendar,
  today: string,
  planFor = schedule,
): string {
  if (!validDate(today)) return "请核对今天的日期";
  if (task.actual) return "已完成，保留原排期";
  if (task.delivery?.actual) return "已开发准出，请单独调整修复安排";
  if (task.locked) return "已锁定，请先解锁并保存";
  if (task.mode === "unknown") return "待估算，请先补充工作量";
  if (task.mode) return "事件和等待请单独指定日期";
  if (task.start) {
    const plan = planFor(task, calendar);
    const first = plan.slots[0]?.day;
    if (!first || !plan.end) return "请核对投入曲线、工期上限和日期范围";
    if (project.freezeUntil && first <= project.freezeUntil)
      return "项目已冻结至 " + project.freezeUntil + "，保留原排期";
    if (first < today) return "已有今天以前的历史投入，保留原排期";
  }
  return "";
}

/** Own the edited tasks and layout. Share untouched branches across undo snapshots. */
function edit(
  data: Data,
  projectId: string,
  ids: readonly string[],
  today: string,
) {
  const current = data.projects.find((p) => p.id === projectId);
  if (!current) throw Error("项目已变化，请重新打开沉浸排期");
  const layout = normalizeStudio(data, current);
  const selected = new Set(ids);
  const order = layout.order.filter((id) => selected.has(id));
  if (!ids.length || order.length !== ids.length)
    throw Error("请选择本项目中的执行项，不能重复选择");
  const byId = new Map<string, Task>();
  function copySelected(items: Task[]) {
    if (!items.some((t) => selected.has(t.id))) return items;
    return items.map((task) => {
      if (!selected.has(task.id)) return task;
      // These operations change top-level fields and the development
      // profile only. Dependencies and delivery settings remain immutable.
      const copy = { ...task };
      if (task.profile) copy.profile = task.profile.slice();
      byId.set(task.id, copy);
      return copy;
    });
  }
  const project = {
    ...current,
    studio: layout,
    features: current.features.map((feature) => {
      const tasks = copySelected(feature.tasks);
      return tasks === feature.tasks ? feature : { ...feature, tasks };
    }),
    ...(current.rootTasks && { rootTasks: copySelected(current.rootTasks) }),
  };
  const draft = {
    ...data,
    projects: data.projects.map((p) => (p === current ? project : p)),
  };
  const tasks = order.map((id) => byId.get(id)!);
  function checkTasks() {
    // Reuse only the schedule of adjacent equal, uniform tasks within
    // this pass. Still check each task's lock, actuals and freeze window.
    let previous: Task | undefined;
    let last: ReturnType<typeof schedule>;
    const planFor = (t: Task) => {
      if (t.delivery || t.profile) return schedule(t, data.calendar);
      if (
        !previous ||
        previous.start !== t.start ||
        previous.days !== t.days ||
        previous.rate !== t.rate
      ) {
        previous = t;
        last = schedule(t, data.calendar);
      }
      return last;
    };
    for (const t of tasks) {
      const reason = studioBlocked(t, project, data.calendar, today, planFor);
      if (reason)
        throw Error("「" + studioTaskLabel(project, t.id) + "」" + reason);
    }
  }
  function checkMember(owner: string) {
    const person = data.people.find((p) => p.id === owner);
    if (!person) throw Error("请重新选择负责人，成员不存在");
    const skills = new Map(
      person.skills?.map((s) => [normalized(s.name), s.level]),
    );
    for (const task of tasks) {
      const missing = task.skills?.find(
        (s) => (skills.get(normalized(s.name)) ?? 0) < s.level,
      );
      if (missing)
        throw Error(
          "「" +
            studioTaskLabel(project, task.id) +
            "」要求技能 " +
            missing.name +
            " " +
            missing.level +
            " 级",
        );
    }
  }
  function checkBatches(action: "assign" | "move" | "release") {
    if (action !== "release" && layout.fixed.some((f) => selected.has(f.id)))
      throw Error("固定投入不参与批次，请单独调整");
    const groups = layout.batches.filter((g) =>
      g.some((id) => selected.has(id)),
    );
    if (groups.some((g) => !g.every((id) => selected.has(id))))
      throw Error("请选中完整批次，或先将执行项移出批次");
    if (
      action === "move" &&
      tasks.length > 1 &&
      groups[0]?.length !== tasks.length
    )
      throw Error("一次只能移动一个完整批次");
  }
  checkTasks();
  return {
    draft,
    project,
    layout,
    tasks,
    selected,
    checkTasks,
    checkMember,
    checkBatches,
  };
}

// The project scheduler is the authority for ready-task ordering, inherited
// dependencies, phase limits, skills, release dates and repair allocations.
// Clear all affected owners together before it builds its reservation ledger.
function match(
  data: Data,
  project: Project,
  tasks: Task[],
  owner: string,
  from: string,
  today: string,
  refit: boolean,
) {
  if (!tasks.length) return;
  for (const t of tasks) {
    t.owner = "";
    if (refit) t.start = "";
  }
  const rows = planUnassigned(data, project, {
    ids: tasks.map((t) => t.id),
    members: [owner],
    from,
    today,
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const t of tasks) {
    const row = byId.get(t.id);
    if (row?.blocked)
      throw Error("「" + studioTaskLabel(project, t.id) + "」" + row.blocked);
    if (!row?.start || !row.end || row.owner !== owner)
      throw Error(
        "「" + studioTaskLabel(project, t.id) + "」排期已变化，请重新试排",
      );
    t.owner = owner;
    if (refit) {
      t.start = row.start;
      if (row.profile?.length) t.profile = row.profile;
      else delete t.profile;
    }
  }
}

export function assignStudio(
  data: Data,
  projectId: string,
  ids: readonly string[],
  owner: string,
  today: string,
): Data {
  const ctx = edit(data, projectId, ids, today);
  ctx.checkBatches("assign");
  ctx.checkMember(owner);
  // The initial assignment does not invent dates. Previously scheduled work
  // must fit the new owner without changing even its leading zero-load days.
  const scheduled = ctx.tasks.filter((t) => t.start && t.owner !== owner);
  match(ctx.draft, ctx.project, scheduled, owner, today, today, false);
  for (const t of ctx.tasks) t.owner = owner;
  return groupStudioTasks(ctx.draft, projectId, ids);
}

export function moveStudio(
  data: Data,
  projectId: string,
  ids: readonly string[],
  start: string,
  today: string,
  refit = false,
  intent?: { scheduled: boolean; owner: string },
): Data {
  if (!validDate(start)) throw Error("请选择有效的开工日期");
  const ctx = edit(data, projectId, ids, today);
  ctx.checkBatches("move");
  const { tasks, draft, project } = ctx;
  const { owner } = tasks[0];
  if (
    intent &&
    (intent.scheduled !== !!tasks[0].start || owner !== intent.owner)
  )
    throw Error("批次负责人或排期状态已变化，请核对后重新选择落位方式");
  if (!owner || tasks.some((t) => t.owner !== owner))
    throw Error("请先为整批指定同一位负责人");
  ctx.checkMember(owner);
  if (refit || !tasks[0].start) {
    // A refit may reproduce every original booking after another project
    // changes. Compare only the fields the scheduler replaces.
    const previous = tasks[0].start
      ? tasks.map(({ start, profile }) => ({ start, profile }))
      : undefined;
    match(draft, project, tasks, owner, start, today, true);
    if (
      previous?.every(({ start, profile }, i) => {
        const next = tasks[i];
        return (
          start === next.start &&
          profile?.length === next.profile?.length &&
          (!profile ||
            profile.every((load, day) => load === next.profile?.[day]))
        );
      })
    )
      return data;
  } else {
    // A manual shift changes anchors only. Previewing an overload is allowed;
    // resolving it by refitting the profile requires an explicit second action.
    const calendar = data.calendar;
    const target = workingDays(start, calendar, 1).next().value;
    if (!target) throw Error("开工日已超出工作日历范围");
    const anchorsByDate = new Map<string, string>();
    const anchors = tasks.map((t) => {
      let anchor = anchorsByDate.get(t.start);
      if (!anchor) {
        anchor = workingDays(t.start, calendar, 1).next().value!;
        anchorsByDate.set(t.start, anchor);
      }
      return anchor;
    });
    const [earliest, ...later] = [...new Set(anchors)].sort();
    // A calendar change can make the requested shift a no-op. Keep the
    // original anchor and identity so replay does not record an undo step.
    if (earliest === target) return data;
    const offset = workdayDelta(earliest, target, calendar);
    const starts = new Map([[earliest, target]]);
    let previous = earliest;
    for (const anchor of later) {
      // When jumping months, walk just the gap between neighboring starts.
      // For a small nudge of a sparse batch, walk the offset instead.
      const shifted =
        diff(anchor, previous) < Math.abs(offset)
          ? shiftWorkingDays(
              starts.get(previous)!,
              workdayDelta(previous, anchor, calendar),
              calendar,
            )
          : shiftWorkingDays(anchor, offset, calendar);
      if (!shifted) throw Error("批次平移超出工作日历范围");
      starts.set(anchor, shifted);
      previous = anchor;
    }
    for (const [i, task] of tasks.entries())
      task.start = starts.get(anchors[i])!;
  }
  ctx.checkTasks();
  return draft;
}

export function fixStudio(
  data: Data,
  projectId: string,
  id: string,
  owner: string,
  from: string,
  to: string,
  rate: number,
  today: string,
): Data {
  const ctx = edit(data, projectId, [id], today);
  const task = ctx.tasks[0];
  if (task.delivery) throw Error("双阶段交付不能直接改为固定投入");
  ctx.checkMember(owner);
  task.days = fixedStudioDays(from, to, rate, data.calendar);
  task.owner = owner;
  task.start = from;
  task.rate = rate;
  delete task.profile;
  ctx.checkTasks();
  return markStudioFixed(ctx.draft, projectId, id, { from, to, rate });
}

export function releaseStudio(
  data: Data,
  projectId: string,
  ids: readonly string[],
  today: string,
): Data {
  const { draft, tasks, layout, selected, checkBatches } = edit(
    data,
    projectId,
    ids,
    today,
  );
  checkBatches("release");
  for (const task of tasks) {
    task.start = "";
    task.owner = "";
  }
  layout.batches = layout.batches.filter((g) => !selected.has(g[0]));
  layout.fixed = layout.fixed.filter((f) => !selected.has(f.id));
  return draft;
}
