import {
  baselineNode,
  projectBaseline,
  type BaselineMap,
} from "./baselines.ts";
import {
  analyze,
  containers,
  coordinate,
  fmt,
  forecastDue,
  compareDue,
  key,
  schedule,
  MAX_WORKDAYS,
  phaseLimitError,
  workdayDelta,
  type Calendar,
  type Data,
  type Model,
  type Item,
  type Task,
} from "./plan.ts";
import {
  groupRisks,
  allocationOrder,
  worseViolation,
  reviewCascade,
  type DependencyRisk,
} from "./dependencies.ts";
import { dependencyGraph } from "./relations.ts";

export function protectedReason(i: Item, today: string) {
  if (i.overhead) return "公共投入固定";
  if (i.task.mode) return i.task.mode === "unknown" ? "待估算" : "不占用人力";
  if (i.task.actual) return "已完成";
  if (i.task.delivery?.actual)
    return "已开发准出，保留原排期，请单独调整修复预留";
  if (i.task.locked) return "已锁定";
  if (!i.end) return "未排期";
  if (i.end < today) return "历史投入";
  if (
    i.release &&
    (i.release < today || i.release <= (i.project.freezeUntil ?? ""))
  )
    return "开发准出已落入历史或冻结期，请单独调整修复预留";
  if (i.end <= (i.project.freezeUntil ?? "")) return "已冻结";
  return "";
}
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const keys = Object.keys(a).filter((k) => Reflect.get(a, k) !== undefined);
  return (
    keys.length ===
      Object.keys(b).filter((k) => Reflect.get(b, k) !== undefined).length &&
    keys.every(
      (k) => Object.hasOwn(b, k) && same(Reflect.get(a, k), Reflect.get(b, k)),
    )
  );
}
function checkEdges(before: Data, next: Data, ids: string[]) {
  if (
    !before.projects.some(
      (p) =>
        p.features.some((f) => f.predecessors?.length) ||
        containers(p).some((f) => f.tasks.some((t) => t.predecessors?.length)),
    )
  )
    return;
  const old = groupRisks(before),
    changed = new Set(ids);
  for (const [id, r] of groupRisks(next)) {
    const prev = old.get(id)!;
    const worse = worseViolation(r, prev);
    if (
      worse ||
      (changed.has(id) && (r.violation === null || r.earliest === null))
    ) {
      const sources = (worse ? [worse.rule] : r.rules)
        .map(
          (e) =>
            (e.source.phase ? e.source.path : e.source.name) + " " + e.type,
        )
        .join("、");
      const reason = r.task.actual
        ? "已完成"
        : r.task.locked
          ? "已锁定"
          : r.first <= (r.project.freezeUntil ?? "")
            ? "有冻结投入"
            : !changed.has(id)
              ? "未参与调整"
              : "受已有投入限制";
      throw Error(
        "「" +
          r.project.name +
          " / " +
          r.task.name +
          "」" +
          reason +
          "。前置「" +
          sources +
          "」" +
          (worse?.days
            ? "要求再顺延 " + worse.days + " 个工作日"
            : "排期不完整") +
          "。请保留上游交期，或在「交付风险」预演联动顺延。",
      );
    }
  }
}
export function applyProfiles(
  d: Data,
  changes: Map<string, { profile?: Task["profile"] }>,
) {
  for (const p of d.projects)
    for (const f of containers(p))
      for (const t of f.tasks) {
        const fit = changes.get(t.id);
        if (fit) t.profile = fit.profile;
      }
}
// Keep the anchor and all planned loads, moving the entire curve later.
function delayedProfile(task: Task, start: string, calendar: Calendar) {
  const shift = workdayDelta(schedule(task, calendar).start, start, calendar);
  if (shift <= 0 || shift >= MAX_WORKDAYS) return null;
  return [...Array<number>(shift).fill(0), ...(task.profile ?? [])].slice(
    0,
    MAX_WORKDAYS,
  );
}

export function assertPublishedChange(before: Data, next: Data, today: string) {
  const a = analyze(before),
    b = analyze(next),
    expected = structuredClone(before);
  const changes = new Map<string, Task>();
  for (const [id, i] of a.items) {
    const j = b.items.get(id);
    if (!j || same(i.task.profile, j.task.profile)) continue;
    const reason = protectedReason(i, today);
    if (reason) throw Error("「" + i.task.name + "」" + reason + "，不能重排");
    const past = (item: Item) =>
      item.slots.filter(
        (x) => x.day < today || x.day <= (i.project.freezeUntil ?? ""),
      );
    if (!same(past(i), past(j))) throw Error("不能改变历史或冻结投入");
    if (same(i.slots, j.slots)) throw Error("投入未变化，请重新试排");
    changes.set(id, j.task);
  }
  const pending = [...changes.values()].filter((t) => !t.owner);
  if (pending.length) {
    // Unassigned work cannot be chosen for capacity balancing. Replay the
    // assigned changes to verify the precise shifts they require downstream.
    applyProfiles(
      expected,
      new Map([...changes].filter(([, task]) => task.owner)),
    );
    const impact = reviewCascade(before, expected, today, false);
    for (const task of pending) {
      const start = impact.changes.get(task.id);
      if (
        !start ||
        !same(
          task.profile,
          delayedProfile(a.items.get(task.id)!.task, start, before.calendar),
        )
      )
        throw Error("未分配的工作只能按前置依赖联动顺延");
    }
  }
  applyProfiles(expected, changes);
  if (!same(expected, next)) throw Error("发布只允许调整逐日投入");
  if (!changes.size) throw Error("没有可发布的调整");
  const graph = dependencyGraph(next.projects);
  for (const [id, task] of changes) {
    const deadline = graph.deadlines(id, next.calendar)[0];
    const end = b.items.get(id)!.end;
    if (deadline && (!end || end > deadline.date))
      throw Error(
        "「" +
          task.name +
          "」" +
          (end
            ? phaseLimitError(deadline, end)
            : "无法核对阶段截止日期，请重新试排。"),
      );
  }
  checkEdges(before, next, [...changes.keys()]);
  for (const c of b.conflicts) {
    const prior = a.cells.get(key(c.person.id, c.day));
    if (c.used > (prior?.used ?? 0))
      throw Error(
        c.person.name + " 在 " + c.day + " 新增或加重超载，请重新试排",
      );
  }
}

// Charge only newly late or worsened commitments. An unchanged pre-existing
// miss is not a cost of this proposal. A split retains one commitment per
// original gate, so simultaneous delays use the latest contributing child.
function baselineImpact(
  before: Model,
  after: Model,
  changes: Map<string, Task>,
  baselines?: BaselineMap,
) {
  if (!baselines || !changes.size) return { breaches: 0, breachDays: 0 };
  const gates = new Map<
    string,
    { old: string; next: string; target: string; calendar: Calendar }
  >();
  for (const [id, a] of before.items) {
    // Completed siblings cannot move, but their actual dates can already
    // determine either gate of a shared commitment.
    if (a.overhead) continue;
    const base = projectBaseline({ baselines }, a.project);
    const node = baselineNode(base, id);
    if (!base || !node?.source) continue;
    const b = after.items.get(id)!;
    function gate(kind: string, target: string, old: string, next: string) {
      if (!target || !next) return;
      const key = [a.project.id, node!.source, kind].join("/");
      const prev = gates.get(key);
      if (!prev)
        gates.set(key, { old, next, target, calendar: base!.calendar });
      else {
        if (old > prev.old) prev.old = old;
        if (next > prev.next) prev.next = next;
      }
    }
    gate(
      "delivery",
      node.due,
      forecastDue(a.task, a.end),
      forecastDue(b.task, b.end),
    );
    if (a.task.delivery)
      gate(
        "release",
        node.release,
        a.task.delivery.actual || a.release,
        b.task.delivery?.actual || b.release,
      );
  }
  let breaches = 0,
    breachDays = 0;
  for (const { old, next, target, calendar } of gates.values()) {
    const from = old > target ? old : target;
    if (next <= from) continue;
    const { delta } = compareDue(from, next, calendar);
    if (delta && delta > 0) {
      breaches++;
      breachDays += delta;
    }
  }
  return { breaches, breachDays };
}

export function trial(
  data: Data,
  m: Model,
  owner: string,
  ids: string[],
  today: string,
  target = "",
  date = "",
  linked?: { editable?: string[] },
  baselines?: BaselineMap,
) {
  const original = m.conflicts.filter((c) => c.person.id === owner).length;
  const changes = new Map<string, Task>();
  const fail = (
    error: string,
    cascade = new Map<string, DependencyRisk>(),
  ) => ({
    ids,
    order: ids,
    cascade,
    error,
    model: m,
    data,
    remaining: original,
    breaches: 0,
    breachDays: 0,
    delay: 0,
    gap: 0,
    changes: new Map<string, Task>(),
  });
  if (!ids.length) {
    const goal = m.items.get(target);
    const gap =
      date && goal
        ? fmt(goal.slots.reduce((s, x) => s + (x.day > date ? x.load : 0), 0))
        : 0;
    return { ...fail(""), gap };
  }
  if (new Set(ids).size !== ids.length) return fail("请勿重复勾选同一项");
  const constraints = groupRisks(data);
  for (const id of ids) {
    const i = m.items.get(id);
    if (!i) return fail("任务已移除");
    if (!i.task.owner) return fail(i.task.name + " · 未指派");
    const reason = protectedReason(i, today);
    if (reason) return fail(i.task.name + " · " + reason);
    const row = constraints.get(id);
    if (row?.rules.length) {
      if (row.earliest === null) return fail(i.task.name + " · 前置未排期");
    }
  }
  const { order, limits } = allocationOrder(ids, constraints, data.calendar);
  let late = "";
  const fit = coordinate(owner, order, m, data.calendar, {
    today,
    limits,
    deadline: (id) => constraints.get(id)?.deadlines[0],
    onLate: (id, message) => {
      late = "「" + m.items.get(id)!.task.name + "」" + message;
    },
  });
  if (!fit)
    return fail(late || "可用量不足或超出排期范围，请增加人力或减少重排项");
  const next = structuredClone(data);
  applyProfiles(next, fit.changes);
  const cascade = new Map<string, DependencyRisk>();
  if (linked) {
    const impact = reviewCascade(data, next, today, true, linked.editable);
    const blocked = [...impact.rows.values()].filter(
      (r) => r.inScope && r.blocked,
    );
    if (blocked.length)
      return fail(
        "联动受阻 · " +
          blocked
            .slice(0, 5)
            .map(
              (r) => r.project.name + " / " + r.task.name + " · " + r.blocked,
            )
            .join("；") +
          "。请核对前置关系或保留原交期。",
        new Map([...impact.rows].filter(([, r]) => r.inScope)),
      );
    for (const [id, start] of impact.changes) {
      const row = impact.rows.get(id)!;
      const task = row.task;
      if (task.mode)
        return fail(
          task.name +
            " · 试排仅调整投入，事件或等待改期请在「交付风险」联动顺延",
        );
      const profile = delayedProfile(task, start, data.calendar);
      if (!profile) return fail(task.name + " · 顺延后超出可排期范围");
      const shifted = schedule({ ...task, profile }, data.calendar);
      if (!shifted.end || shifted.end !== row.projected)
        return fail(task.name + " · 顺延后超出可排期范围");
      const deadline = row.deadlines[0];
      if (deadline && shifted.end > deadline.date)
        return fail(task.name + " · " + phaseLimitError(deadline, shifted.end));
      task.profile = profile;
      cascade.set(id, row);
    }
  }
  const model = analyze(next);
  let delay = 0;
  for (const id of new Set([...ids, ...cascade.keys()])) {
    const a = m.items.get(id)!,
      b = model.items.get(id)!;
    if (same(a.slots, b.slots)) {
      b.task.profile = a.task.profile;
      continue;
    }
    changes.set(id, b.task);
    delay += Math.max(
      0,
      workdayDelta(
        forecastDue(a.task, a.end),
        forecastDue(b.task, b.end),
        data.calendar,
      ),
    );
  }
  try {
    checkEdges(data, next, [...ids, ...cascade.keys()]);
  } catch (e) {
    return fail((e as Error).message);
  }
  const goal = model.items.get(target);
  const gap =
    date && goal
      ? fmt(goal.slots.reduce((s, x) => s + (x.day > date ? x.load : 0), 0))
      : 0;
  return {
    ids,
    order,
    cascade,
    error: "",
    model,
    data: next,
    ...baselineImpact(m, model, changes, baselines),
    remaining: model.conflicts.filter((c) => c.person.id === owner).length,
    delay,
    gap,
    changes,
  };
}

export type Strategy = "保交期" | "少延期" | "少调整";
// Only consider tasks the user explicitly released. Bound the search for large groups.
export function recommend(
  data: Data,
  m: Model,
  owner: string,
  ids: string[],
  today: string,
  strategy: Strategy,
  target: string,
  date: string,
  linked?: { editable?: string[] },
  baselines?: BaselineMap,
) {
  const run = (order: string[]) =>
    trial(data, m, owner, order, today, target, date, linked, baselines);
  let best = run(ids);
  const cost = (r: typeof best) => {
    const n = r.changes.size;
    return [
      Number(!!r.error),
      r.remaining,
      ...(strategy === "保交期"
        ? [
            Number(!!date && (r.model.items.get(target)?.end ?? "") > date),
            r.gap,
            r.breaches,
            r.breachDays,
            r.delay,
            n,
          ]
        : strategy === "少延期"
          ? [r.breachDays, r.breaches, r.delay, n]
          : [n, r.breaches, r.breachDays, r.delay]),
    ];
  };
  const consider = (order: string[]) => {
    const r = run(order),
      a = cost(r),
      b = cost(best);
    const i = a.findIndex((x, i) => x !== b[i]);
    if (i >= 0 && a[i] < b[i]) best = r;
  };
  if (ids.length <= 4 && m.items.size <= 200 && m.cells.size < 5000) {
    function visit(order: string[], rest: string[]) {
      for (const id of rest) {
        const o = [...order, id];
        consider(o);
        visit(
          o,
          rest.filter((x) => x !== id),
        );
      }
    }
    visit([], ids);
  } else {
    const due = (id: string) => {
      const i = m.items.get(id)!;
      const node = baselineNode(projectBaseline({ baselines }, i.project), id);
      return (
        (i.task.delivery && node?.release) ||
        node?.due ||
        forecastDue(i.task, i.end)
      );
    };
    consider([...ids].sort((a, b) => due(a).localeCompare(due(b))));
    consider([...ids].reverse());
    if (ids.includes(target)) {
      consider([target, ...ids.filter((id) => id !== target)]);
      if (ids.length > 1) consider(ids.filter((id) => id !== target));
    }
  }
  return best;
}
