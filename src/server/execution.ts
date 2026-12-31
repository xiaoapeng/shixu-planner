import type { LedgerMove } from "./ledger.ts";
import { indexTree, type TreeNode } from "../domain/tree.ts";
import { samePlanValue } from "../domain/planValue.ts";
import { z } from "zod";
import {
  containers,
  validDate,
  type Data,
  type Member,
  type Task,
} from "../domain/plan.ts";
import { today } from "../runtime.ts";
import {
  previousStepDay,
  releasable,
  transitionTask,
  transitionActions,
  isTransitionAction,
  withdrawnDeliveryAction,
  workHistoryPageSize,
  type LedgerEntry,
  type Transition,
  type WorkEvent,
  type WorkState,
} from "../domain/execution.ts";
import { authorize, check, protectSchedule, validate } from "./validate.ts";

const id = z.string().min(1);
const link = z.object({ account: id, person: id }).strict();
const remaining = z
  .number()
  .min(0)
  .max(3000)
  .refine((v) => Math.round(v * 100) / 100 === v);
const entry = link.extend({
  project: id,
  task: id,
  status: z.enum(["active", "blocked", "review"]),
  note: z.string().max(500).optional(),
  remaining: remaining.optional(),
  at: z.number().int().nonnegative(),
});
const stageSchema = z.enum(["development", "repair", "overhead"]);
const event = z
  .object({
    project: id,
    task: id,
    person: z.string(),
    title: id,
    day: z.string().refine(validDate),
    at: z.number().int().nonnegative(),
    by: z.string(),
    action: id,
    account: id.optional(),
    archived: z.literal(true).optional(),
    stage: stageSchema.optional(),
    days: remaining.optional(),
  })
  .strict()
  .refine((e) => (e.stage === undefined) === (e.days === undefined));

export function parseEvent(raw: string) {
  try {
    return event.parse(JSON.parse(raw));
  } catch {
    check(false, "无法识别台账记录，请核对服务端版本和备份", 409);
  }
}

const schema = z
  .object({
    version: z.literal(1),
    links: z.array(link),
    progress: z.array(entry),
    events: z.array(event).optional(),
  })
  .strict();
type Work = z.infer<typeof schema>;

function tasks(data: Data) {
  const items = new Map<string, { project: string; task: Task }>();
  for (const project of data.projects)
    for (const feature of containers(project))
      for (const task of feature.tasks)
        items.set(task.id, { project: project.id, task });
  return items;
}

// Validate the original references before applying edits, then prune against
// the committed plan. Undo and reuse of an ID must not revive private notes.
export function pruneWork(work: Work, data: Data, members: Member[]) {
  if (!work.links.length && !work.progress.length) return;
  const accounts = new Set(members.map((m) => m.id));
  const people = new Set(data.people.map((p) => p.id));
  work.links = work.links.filter(
    (l) => accounts.has(l.account) && people.has(l.person),
  );
  if (!work.progress.length) return;
  const bindings = new Map(work.links.map((l) => [l.account, l.person]));
  const items = tasks(data);
  work.progress = work.progress.filter((p) => {
    const item = items.get(p.task);
    return (
      bindings.get(p.account) === p.person &&
      item?.project === p.project &&
      item.task.owner === p.person &&
      !item.task.actual &&
      (p.status !== "review" ||
        (!!item.task.start &&
          (!item.task.delivery ||
            (!!item.task.delivery.actual && !item.task.delivery.repairing)))) &&
      (p.remaining === undefined || !item.task.mode)
    );
  });
}

export function loadWork(raw: string, data: Data, members: Member[]): Work {
  if (raw === "{}") return { version: 1, links: [], progress: [] };
  const error = "无法识别当前执行反馈格式，请核对服务端版本和备份";
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    check(false, error, 409);
  }
  const result = schema.safeParse(value);
  check(result.success, error, 409);
  const work = result.data;
  check(
    new Set(work.links.map((l) => l.account)).size === work.links.length &&
      new Set(work.links.map((l) => l.person)).size === work.links.length &&
      new Set(work.progress.map((p) => p.task)).size === work.progress.length,
    error,
    409,
  );
  pruneWork(work, data, members);
  return work;
}

function record(
  work: Work,
  me: Member,
  now: number,
  project: string,
  task: Pick<Task, "id" | "owner" | "name">,
  action: string,
  day: string,
  effort?: Pick<LedgerEntry, "stage" | "days">,
) {
  (work.events ??= []).push({
    project,
    task: task.id,
    title: task.name,
    person: task.owner,
    day,
    action,
    at: now,
    by: me.name,
    account: work.links.find((l) => l.person === task.owner)?.account,
    ...effort,
  });
}

// A leaf promoted to a summary keeps its public node ID. Transfer private
// records only across the new, direct edge whose execution facts match.
// Moving an existing sibling under the new summary must not steal its ledger.
function executionFacts(t: Task) {
  return [
    t.owner,
    t.mode,
    t.start,
    t.rate,
    t.days,
    t.profile,
    t.waitDays,
    t.waitUnit,
    t.delivery,
    t.actual,
  ];
}
function followInheritedWork(
  work: Work,
  before: Data,
  next: Data,
): LedgerMove[] {
  const moves: LedgerMove[] = [];
  const active = work.events?.filter((e) => !e.archived) ?? [];
  if (!active.length) return moves;
  const recorded = new Set(
    active.map((e) => JSON.stringify([e.project, e.task])),
  );
  function nodes(data: Data) {
    const out = new Map<string, { project: string; node: TreeNode }>();
    for (const p of data.projects)
      for (const node of indexTree(p).rows)
        out.set(node.id, { project: p.id, node });
    return out;
  }
  const old = nodes(before),
    current = nodes(next);
  const transfers = new Map<string, string>();
  for (const [id, { project, node }] of old) {
    if (!node.task || !recorded.has(JSON.stringify([project, id]))) continue;
    const message =
      "「" +
      node.name +
      "」已有实际记录，请保留同项目、同负责人和原排期的唯一继承项，再单独调整";
    const replacement = current.get(id);
    check(!replacement || replacement.project === project, message);
    if (replacement?.node.task) continue;
    let target: Task | undefined;
    if (replacement) {
      const added = replacement.node.children.filter((n) => !old.has(n.id));
      check(added.length === 1, message);
      target = added[0].task;
    } else {
      const parent = current.get(node.parentId);
      if (!parent?.node.task) continue; // A genuine deletion retains sunk cost.
      check(parent.project === project, message);
      const removed = old
        .get(node.parentId)!
        .node.children.filter((n) => !current.has(n.id));
      check(removed.length === 1 && removed[0] === node, message);
      target = parent.node.task;
    }
    check(
      target &&
        samePlanValue(executionFacts(target), executionFacts(node.task)) &&
        !recorded.has(JSON.stringify([project, target.id])),
      message,
    );
    transfers.set(JSON.stringify([project, id]), target.id);
    moves.push({ project, task: id, to: target.id });
  }
  if (!transfers.size) return moves;
  for (const entry of [...active, ...work.progress]) {
    const inherited = transfers.get(
      JSON.stringify([entry.project, entry.task]),
    );
    if (inherited) entry.task = inherited;
  }
  return moves;
}

// Direct plan edits, including undo, are still permitted for editors. Record
// factual changes separately so an undo cannot erase the original event.
export function recordPlanFacts(
  work: Work,
  before: Data,
  next: Data,
  me: Member,
  now: number,
) {
  const moves = followInheritedWork(work, before, next);
  const old = tasks(before);
  for (const { project, task } of tasks(next).values()) {
    const previous = old.get(task.id);
    if (!previous || previous.project !== project) continue;
    const t = previous.task;
    // A save/batch may declare completion without sending a workflow action.
    // Enforce the same gate using the persisted state, not draft flags.
    if (t.delivery && !t.actual && task.actual) {
      check(
        t.delivery.actual && task.delivery?.actual === t.delivery.actual,
        "请先确认开发准出，再登记完整交付",
      );
      const reason = transitionTask(
        structuredClone(t),
        "deliver",
        task.actual,
        today(),
        previousStepDay(work.events, project, task.id),
      );
      check(!reason, reason ?? "请核对交付日期");
    }
    if (task.delivery?.actual !== t.delivery?.actual)
      record(
        work,
        me,
        now,
        project,
        task,
        task.delivery?.actual
          ? transitionActions.release
          : transitionActions.withdraw,
        task.delivery?.actual ?? today(),
      );
    if (task.actual !== t.actual)
      record(
        work,
        me,
        now,
        project,
        task,
        task.actual ? transitionActions.deliver : withdrawnDeliveryAction,
        task.actual ?? today(),
      );
    if (
      task.delivery?.actual &&
      task.delivery.actual === t.delivery?.actual &&
      !!task.delivery.repairing !== !!t.delivery?.repairing
    )
      record(
        work,
        me,
        now,
        project,
        task,
        task.delivery.repairing
          ? transitionActions.repair
          : transitionActions.regress,
        today(),
      );
  }
  return moves;
}

// New clients only need recent history in the initial response. Retain the
// latest transition even after many corrections for delivery date validation.
// The newest project event (used to check reconciliation) is always included.
function summarize(
  events: WorkEvent[],
  totals: Map<string, number>,
): Pick<WorkState, "historyCounts" | "events"> {
  const counts = new Map<string, number>();
  const steps = new Set<string>();
  const recent: WorkEvent[] = [];
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const key = e.project + "/" + e.task;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    const latestStep = !steps.has(key) && isTransitionAction(e.action);
    if (latestStep) steps.add(key);
    if (count <= workHistoryPageSize || latestStep) recent.push(e);
  }
  const long = [...totals].filter(([, count]) => count > workHistoryPageSize);
  return {
    events: recent.reverse(),
    historyCounts: long.length ? Object.fromEntries(long) : undefined,
  };
}

export function visibleWork(
  work: Work,
  members: Member[],
  me: Member,
  compact = false,
  weights?: Map<WorkEvent, number>,
): WorkState {
  const bindings = new Map(work.links.map((l) => [l.account, l.person]));
  const events: WorkEvent[] = [];
  const ledger = new Map<string, LedgerEntry | undefined>();
  const totals = new Map<string, number>();
  for (const row of work.events ?? []) {
    const { account, archived, ...e } = row;
    if (archived) continue;
    const visible =
      me.manager ||
      me.projects.includes(e.project) ||
      (account === me.id && bindings.get(me.id) === e.person);
    if (visible) {
      events.push(e);
      if (compact) {
        const key = e.project + "/" + e.task;
        totals.set(key, (totals.get(key) ?? 0) + (weights?.get(row) ?? 1));
      }
    }
    if (e.stage !== undefined && e.days !== undefined) {
      // Latest confirmed daily value wins, even when it is zero. Filter
      // visibility after resolving corrections to avoid reviving an old value.
      const key = JSON.stringify([e.project, e.task, e.person, e.stage, e.day]);
      if (visible) ledger.set(key, { ...e, stage: e.stage, days: e.days });
      // Preserve the first visible position even across corrections by
      // another account. A hidden value must never appear in the response.
      else if (ledger.has(key)) ledger.set(key, undefined);
    }
  }
  const entries: LedgerEntry[] = [];
  for (const entry of ledger.values()) if (entry) entries.push(entry);
  return {
    ...(compact && events.length
      ? summarize(events, totals)
      : { events: events.length ? events : undefined }),
    ledger: entries.length ? entries : undefined,
    person: bindings.get(me.id),
    accounts: me.manager
      ? members.map(({ id, name }) => ({ id, name, person: bindings.get(id) }))
      : undefined,
    progress: work.progress.flatMap(({ project, account, person, ...p }) =>
      me.manager ||
      me.projects.includes(project) ||
      (account === me.id && bindings.get(me.id) === person)
        ? [p]
        : [],
    ),
  };
}

const fields = {
  bind: ["person", "account"],
  progress: ["task", "status", "note", "remaining"],
  accept: ["task", "actual"],
  logEffort: ["task", "stage", "days", "day"],
  transition: ["task", "step", "day", "releaseUnused", "releasePreviewDay"],
};
export function applyWork(
  work: Work,
  data: Data,
  members: Member[],
  me: Member,
  op: keyof typeof fields,
  b: Record<string, unknown>,
  now: number,
): Data {
  const allowed = [
    "op",
    "group",
    "revision",
    "secure",
    "resources",
    "featureTree",
    "planning",
    "dependencyTree",
    "dualDelivery",
    "workSummary",
    "viewer",
    ...fields[op],
  ];
  check(
    typeof b.group === "string" &&
      b.group &&
      Object.keys(b).every((k) => allowed.includes(k)),
    "请核对工作组及操作参数",
  );
  if (op === "bind") {
    check(me.manager, "仅组管理者可修改账号绑定", 403);
    const { person, account } = b;
    check(
      typeof person === "string" && data.people.some((p) => p.id === person),
      "请选择本组排期成员",
    );
    check(
      typeof account === "string" &&
        (!account || members.some((m) => m.id === account)),
      "请选择本组账号",
    );
    if (!account) {
      work.links = work.links.filter((l) => l.person !== person);
    } else {
      check(
        !work.links.some((l) => l.person === person || l.account === account),
        "账号或成员已绑定，请先解除原绑定",
      );
      work.links.push({ person, account });
    }
    return data;
  }

  const binding = work.links.find((l) => l.account === me.id);
  const item = typeof b.task === "string" ? tasks(data).get(b.task) : undefined;
  if (op === "logEffort" || op === "transition" || item?.task.delivery)
    check(b.dualDelivery === true, "请刷新到支持双阶段交付的客户端", 409);
  if (op === "logEffort") {
    const overheadProject = data.projects.find((p) =>
      p.overheads?.some((h) => h.id === b.task),
    );
    const overhead = overheadProject?.overheads?.find((h) => h.id === b.task);
    const target = item?.task ?? overhead;
    const project = item?.project ?? overheadProject?.id;
    check(
      target && project && !item?.task.mode,
      "仅普通工作及公共投入可确认研发人日",
    );
    check(
      me.manager ||
        me.projects.includes(project) ||
        (!!binding && binding.person === target.owner),
      "只能登记本人或授权项目的实际投入",
      403,
    );
    const { day } = b;
    check(
      typeof day === "string" && validDate(day) && day <= today(),
      "实际投入日期不能晚于今天",
    );
    const stage = stageSchema.safeParse(b.stage);
    check(
      stage.success &&
        (overhead
          ? stage.data === "overhead"
          : stage.data === "development" ||
            (stage.data === "repair" && !!item?.task.delivery)),
      "请核对工作所属阶段",
    );
    if (!me.manager && !me.projects.includes(project)) {
      const original = work.events?.findLast(
        (e) =>
          !e.archived &&
          e.project === project &&
          e.task === target.id &&
          e.person === target.owner &&
          e.day === day &&
          e.stage === stage.data,
      );
      check(
        !original || original.account === me.id,
        "请由项目编辑者核对该日记录",
        403,
      );
    }
    const value = remaining.safeParse(b.days);
    check(value.success, "实际投入应为 0–3000 人日，最多两位小数");
    record(work, me, now, project, target, "确认实际投入", day, {
      stage: stage.data,
      days: value.data,
    });
    return data;
  }
  check(item, "请选择本组执行项");
  const { project, task } = item;
  if (op === "transition") {
    const { step, day } = b;
    const editor = me.manager || me.projects.includes(project);
    check(
      editor || (binding && binding.person === task.owner),
      "仅当前负责人或项目编辑者可流转",
      403,
    );
    check(
      typeof step === "string" &&
        Object.hasOwn(transitionActions, step) &&
        typeof day === "string",
      "请核对操作和实际日期",
    );
    check(
      editor || !["deliver", "reopen", "withdraw"].includes(step),
      "确认交付、撤回准出或重新打开需要项目编辑权限",
      403,
    );
    const next = structuredClone(data);
    const target = tasks(next).get(task.id)!.task;
    const projectPlan = data.projects.find((p) => p.id === project)!;
    const date = today();
    const reason = transitionTask(
      target,
      step as Transition,
      day,
      date,
      previousStepDay(work.events, project, task.id),
    );
    if (b.releaseUnused !== undefined || b.releasePreviewDay !== undefined) {
      check(editor, "释放未来人力需要项目编辑权限", 403);
      check(
        b.releaseUnused === true &&
          (step === "release" || step === "deliver") &&
          target.delivery,
        "此操作不能释放预留",
      );
      // Legacy clients have no preview date. Only a same-day actual can
      // safely rule out a preview made yesterday on those clients.
      const preview = b.releasePreviewDay;
      if (preview === undefined) {
        check(
          day === date,
          "请刷新页面后重新核对补录时可释放的预留人力。",
          409,
        );
      } else {
        check(
          typeof preview === "string" && validDate(preview),
          "请核对预留人力的预览日期",
        );
        check(
          preview === date,
          "北京时间日期已变化，未提交流转。请重新核对可释放的预留人力。",
          409,
        );
      }
      const available = releasable(
        task,
        projectPlan,
        data.calendar,
        step,
        date,
      );
      check(
        !available.error && available.days > 0,
        available.error || "没有可释放的未来投入",
      );
      if (step === "release") target.delivery.freeDevelopment = date;
      else target.delivery.freeRepair = date;
    }
    check(!reason, reason ?? "请核对交付节点");
    const checked = validate(next, data);
    protectSchedule(data, checked);
    // A bound contributor may only advance their own task through the
    // operations above. No client-provided plan fields are ever copied.
    record(
      work,
      me,
      now,
      project,
      task,
      transitionActions[step as Transition],
      day,
    );
    work.progress = work.progress.filter((p) => p.task !== task.id);
    return checked;
  }
  check(!task.actual, "该项已经完成");
  if (op === "accept") {
    check(
      me.manager || me.projects.includes(project),
      "验收需要项目编辑权限",
      403,
    );
    check(
      work.progress.some((p) => p.task === task.id && p.status === "review"),
      "该项尚未申请验收",
    );
    check(typeof b.actual === "string", "请填写实际完成日期");
    const next = structuredClone(data);
    const target = tasks(next).get(task.id)!.task;
    if (task.delivery) {
      const reason = transitionTask(
        target,
        "deliver",
        b.actual,
        today(),
        previousStepDay(work.events, project, task.id),
      );
      check(!reason, reason ?? "请核对交付节点");
    } else target.actual = b.actual;
    if (task.delivery || b.dualDelivery === true)
      record(work, me, now, project, task, transitionActions.deliver, b.actual);
    const checked = validate(next, data);
    authorize(data, checked, me);
    protectSchedule(data, checked);
    return checked;
  }

  check(
    binding && binding.person === task.owner,
    "只能反馈本人负责的执行项",
    403,
  );
  const { status, note, remaining: effort } = b;
  work.progress = work.progress.filter((p) => p.task !== task.id);
  if (
    task.delivery &&
    (status === "idle" ||
      status === "active" ||
      status === "blocked" ||
      status === "review")
  )
    record(
      work,
      me,
      now,
      project,
      task,
      {
        idle: "撤回反馈",
        active: task.delivery.actual ? "更新进展" : "开发中",
        blocked: "受阻",
        review: "申请交付",
      }[status],
      today(),
    );
  if (status === "idle") {
    check(
      note === undefined && effort === undefined,
      "清除反馈时不可填写备注或剩余人日",
    );
    return data;
  }
  check(
    status === "active" || status === "blocked" || status === "review",
    "请选择有效的执行状态",
  );
  check(
    note === undefined || (typeof note === "string" && note.length <= 500),
    "反馈备注最多 500 字",
  );
  check(status !== "blocked" || note?.trim(), "请填写受阻原因");
  check(
    status !== "review" ||
      !task.delivery ||
      (task.delivery.actual && !task.delivery.repairing),
    "请完成准出或提交回归，再申请交付",
  );
  check(status !== "review" || task.start, "申请验收前请先排期");
  check(
    status !== "review" || effort === undefined || effort === 0,
    "申请完成时剩余人日应为 0",
  );
  check(effort === undefined || !task.mode, "仅普通工作可填剩余人日");
  const value = remaining.optional().safeParse(effort);
  check(value.success, "剩余人日应为 0–3000，最多两位小数");
  work.progress.push({
    ...binding,
    project,
    task: task.id,
    status,
    at: now,
    note: note?.trim() || undefined,
    remaining: value.data,
  });
  return data;
}
