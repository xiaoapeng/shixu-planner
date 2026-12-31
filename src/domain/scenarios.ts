import { recommendationOrders } from "./recommendOrders.ts";
import { samePlanValue as same } from "./planValue.ts";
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
  if (i.project.studio?.fixed.some((f) => f.id === i.task.id))
    return "固定投入，请在沉浸排期中单独调整";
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
function checkEdges(
  before: Data,
  next: Data,
  ids: string[],
  original?: Map<string, DependencyRisk>,
) {
  if (
    !before.projects.some(
      (p) =>
        p.features.some((f) => f.predecessors?.length) ||
        containers(p).some((f) => f.tasks.some((t) => t.predecessors?.length)),
    )
  )
    return;
  const old = original ?? groupRisks(before),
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
  after: Pick<Model, "items">,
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
    const b = after.items.get(id) ?? a;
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

function place(
  data: Data,
  m: Model,
  owner: string,
  ids: string[],
  today: string,
  constraints: Map<string, DependencyRisk>,
) {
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
  return { order, fit, late };
}
function gapAt(goal: Item | undefined, date: string) {
  return date && goal
    ? fmt(goal.slots.reduce((s, x) => s + (x.day > date ? x.load : 0), 0))
    : 0;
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
  cachedRisks?: Map<string, DependencyRisk>,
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
    return { ...fail(""), gap: gapAt(m.items.get(target), date) };
  }
  if (new Set(ids).size !== ids.length) return fail("请勿重复勾选同一项");
  const constraints = cachedRisks ?? groupRisks(data);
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
  const { order, fit, late } = place(data, m, owner, ids, today, constraints);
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
    checkEdges(data, next, [...ids, ...cascade.keys()], constraints);
  } catch (e) {
    return fail((e as Error).message);
  }
  const gap = gapAt(model.items.get(target), date);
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
const modes: Strategy[] = ["保交期", "少延期", "少调整"];
type Trial = ReturnType<typeof trial>;
type Score = Pick<
  Trial,
  "remaining" | "delay" | "breaches" | "breachDays" | "gap"
> & { late: boolean; count: number; excess: number };
function excess(m: Model, owner: string) {
  return fmt(
    m.conflicts.reduce(
      (sum, c) => sum + (c.person.id === owner ? c.used - c.limit : 0),
      0,
    ),
  );
}
function cost(r: Score, mode: Strategy) {
  const n = r.count;
  return [
    r.remaining,
    r.excess,
    ...(mode === "保交期"
      ? [Number(r.late), r.gap, r.breaches, r.breachDays, r.delay, n]
      : mode === "少延期"
        ? [r.breachDays, r.breaches, r.delay, n]
        : [n, r.breaches, r.breachDays, r.delay]),
  ];
}
function compare(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function search(
  data: Data,
  m: Model,
  owner: string,
  ids: string[],
  today: string,
  linked: { editable?: string[] } | undefined,
  target: string,
  date: string,
  baselines?: BaselineMap,
) {
  const risks = groupRisks(data);
  const run = (order: string[]) =>
    trial(data, m, owner, order, today, target, date, linked, baselines, risks);
  function fallback(examined: number, exhaustive: boolean) {
    const result = run(ids);
    return { examined, exhaustive, best: () => result };
  }
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => {
      const item = m.items.get(id);
      return (
        !item ||
        item.task.owner !== owner ||
        protectedReason(item, today) ||
        !risks.has(id)
      );
    })
  )
    return fallback(0, false);
  const due = (id: string) => {
    const item = m.items.get(id)!;
    const node = baselineNode(projectBaseline({ baselines }, item.project), id);
    return (
      (item.task.delivery && node?.release) ||
      node?.due ||
      forecastDue(item.task, item.end)
    );
  };
  const { orders, exhaustive } = recommendationOrders(
    ids,
    m,
    risks,
    target,
    due,
  );
  const affected = new Set(ids);
  for (const [id, row] of risks) {
    if (row.rules.some((r) => r.source.leaves.some((t) => ids.includes(t.id))))
      affected.add(id);
  }
  const { limits } = allocationOrder([], risks, data.calendar);
  const late = (goal?: Item) => !!date && (goal?.end ?? "") > date;
  type Candidate = {
    ids: string[];
    scores: Record<Strategy, number[]>;
    bound?: Score;
    result?: Trial;
  };
  const pool: Candidate[] = [];
  const seen = new Set<string>();
  // Score only new curves. An unchanged downstream row with clean gates
  // needs no cascade. Recheck any ambiguous gates with the real trial.
  for (const order of orders) {
    const { fit } = place(data, m, owner, order, today, risks);
    if (!fit) continue;
    const signature = JSON.stringify(
      [...fit.changes].sort(([a], [b]) => a.localeCompare(b)),
    );
    if (seen.has(signature)) continue;
    seen.add(signature);
    const changes = new Map<string, Task>();
    const placed = new Map<
      string,
      { first: string; due: string; release: string }
    >();
    const updates = new Map<string, Item>();
    let irreversible = 0;
    let delay = 0;
    for (const [id, { profile }] of fit.changes) {
      const item = m.items.get(id)!;
      const task = { ...item.task, profile };
      const next = schedule(task, data.calendar);
      if (same(item.slots, next.slots)) continue;
      updates.set(id, { ...item, task, ...next });
      changes.set(id, task);
      // A cascade only adds leading pauses. It cannot restore an earlier
      // first slot, shorten a curve or undo a change to a root task.
      if (
        linked &&
        (!risks.get(id)!.rules.length ||
          next.slots[0].day >= item.slots[0].day ||
          next.end > item.end)
      )
        irreversible++;
      delay += Math.max(
        0,
        workdayDelta(
          forecastDue(item.task, item.end),
          forecastDue(task, next.end),
          data.calendar,
        ),
      );
      placed.set(id, {
        first: next.slots[0].day,
        due: next.end,
        release: next.release || next.end,
      });
    }
    let uncertain = false,
      blocked = false;
    for (const id of affected) {
      const row = risks.get(id)!;
      if (!row.rules.length) continue;
      const gate = limits(id, placed),
        event = placed.get(id) ?? row;
      if (
        !gate ||
        !event.due ||
        event.first < gate.start ||
        event.due < gate.finish
      ) {
        uncertain = true;
        if (!linked && gate && event.due && row.violation === 0) {
          blocked = true;
          break;
        }
      }
    }
    if (blocked) continue;
    const goal = updates.get(target) ?? m.items.get(target);
    // On a still overloaded day, allocation cannot add new work. Only
    // historical and frozen slots of the released bookings can remain.
    const excess = fmt(
      fit.remaining.reduce((total, day) => {
        const c = m.cells.get(key(owner, day))!;
        const freed = c.items.reduce(
          (n, { item, load }) =>
            n +
            (fit.changes.has(item.task.id) &&
            day >= today &&
            day > (item.project.freezeUntil ?? "")
              ? load
              : 0),
          0,
        );
        return total + c.used - c.limit - freed;
      }, 0),
    );
    const score: Score = {
      excess,
      count: changes.size,
      delay,
      remaining: fit.remaining.length,
      late: late(goal),
      gap: gapAt(goal, date),
      ...baselineImpact(m, { items: updates }, changes, baselines),
    };
    pool.push({
      ids: order,
      bound:
        linked && uncertain
          ? { ...score, remaining: 0, excess: 0, count: irreversible }
          : undefined,
      scores: {
        保交期: cost(score, "保交期"),
        少延期: cost(score, "少延期"),
        少调整: cost(score, "少调整"),
      },
    });
  }
  if (!pool.length) return fallback(orders.length, exhaustive);
  // A linked shift can change both the workload and the objective. Resolve
  // those candidates separately; only fully replayed schedules can win.
  const replay = (c: Candidate) => (c.result ??= run(c.ids));
  const scoreOf = (r: Trial, mode: Strategy) =>
    cost(
      {
        ...r,
        excess: excess(r.model, owner),
        count: r.changes.size,
        late: late(r.model.items.get(target)),
      },
      mode,
    );
  const winners = new Map<Strategy, Trial>();
  let complete = exhaustive;
  for (const mode of modes) {
    const ranked = [...pool].sort(
      (a, b) =>
        compare(a.scores[mode], b.scores[mode]) ||
        Number(!!a.bound) - Number(!!b.bound),
    );
    let best: Trial | undefined, score: number[] | undefined;
    // Do not let blocked cascades exhaust the budget for schedules that
    // can stand on their own, even if many projections have equal scores.
    let budget = ids.length <= 4 ? Infinity : 12;
    for (const c of ranked) {
      if (
        score &&
        compare(c.bound ? cost(c.bound, mode) : c.scores[mode], score) >= 0
      )
        continue;
      if (c.bound && !c.result && budget-- <= 0) {
        complete = false;
        continue;
      }
      const result = replay(c);
      if (result.error) continue;
      const value = scoreOf(result, mode);
      if (!score || compare(value, score) < 0) {
        best = result;
        score = value;
      }
    }
    winners.set(mode, best ?? replay(ranked[0]));
  }
  // Later strategies may have replayed a linked schedule outside an
  // earlier strategy's budget. Share all verified improvements.
  if (!complete)
    for (const mode of modes) {
      let best = winners.get(mode)!;
      for (const { result } of pool) {
        if (!result || result.error) continue;
        if (
          best.error ||
          compare(scoreOf(result, mode), scoreOf(best, mode)) < 0
        )
          best = result;
      }
      winners.set(mode, best);
    }
  return {
    examined: orders.length,
    exhaustive: complete,
    best: (mode: Strategy) => winners.get(mode)!,
  };
}

// The order used to find a solution need not be unique. Only fold strategies
// together if they make the same adjustments, including downstream work.
export function sameAdjustments(a: Trial, b: Trial) {
  if (a === b) return true;
  if (a.changes.size !== b.changes.size || a.error !== b.error) return false;
  for (const id of a.changes.keys()) {
    if (
      !b.changes.has(id) ||
      !same(a.model.items.get(id)?.slots, b.model.items.get(id)?.slots)
    )
      return false;
  }
  return true;
}

export function compareRecommendations(
  data: Data,
  m: Model,
  owner: string,
  ids: string[],
  today: string,
  linked: { editable?: string[] } | undefined,
  target: string,
  date: string,
  baselines?: BaselineMap,
) {
  const { best, examined, exhaustive } = search(
    data,
    m,
    owner,
    ids,
    today,
    linked,
    target,
    date,
    baselines,
  );
  const variants: Trial[] = [];
  return modes.map((mode) => {
    const r = best(mode);
    let variant = variants.findIndex((v) => sameAdjustments(v, r));
    if (variant < 0) variant = variants.push(r) - 1;
    const goal = r.model.items.get(target);
    return {
      mode,
      variant,
      ids: r.ids,
      error: r.error,
      examined,
      exhaustive,
      remaining: r.remaining,
      excess: excess(r.model, owner),
      delay: r.delay,
      changes: r.changes.size,
      changedIds: [...r.changes.keys()],
      targetDue: goal ? forecastDue(goal.task, goal.end) : "",
      gap: r.gap,
      group: r.model.conflicts.length,
      misses: r.breaches,
    };
  });
}

export function recommend(
  data: Data,
  m: Model,
  owner: string,
  ids: string[],
  today: string,
  strategy: Strategy | "减少调整" | "减少延期" | "优先保障交期",
  target: string,
  date: string,
  linked?: { editable?: string[] },
  baselines?: BaselineMap,
) {
  const { best, examined, exhaustive } = search(
    data,
    m,
    owner,
    ids,
    today,
    linked,
    target,
    date,
    baselines,
  );
  const mode =
    strategy === "减少调整"
      ? "少调整"
      : strategy === "减少延期"
        ? "少延期"
        : strategy === "优先保障交期"
          ? "保交期"
          : strategy;
  return { ...best(mode), examined, exhaustive };
}
