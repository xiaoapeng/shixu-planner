import { protectionError } from "../domain/protection.ts";
import { samePlanValue } from "../domain/planValue.ts";
import { reconcileStudio } from "../domain/studioReconcile.ts";
import { overheadItem } from "../domain/overhead.ts";
import { z } from "zod";
import { indexTree } from "../domain/tree.ts";
import { dependencyGraph } from "../domain/relations.ts";
import {
  validDate,
  diff,
  duration,
  schedule,
  containers,
  MAX_WORKDAYS,
  DESCRIPTION_LIMIT,
  type Data,
  type Member,
} from "../domain/plan.ts";
import { today } from "../runtime.ts";
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const lineage = z
  .array(id)
  .min(1)
  .refine((path) => new Set(path).size === path.length)
  .optional();
const name = z.string().trim().min(1).max(80);
const date = z.string().refine(validDate);
const color = z.number().int().min(0).max(7);
const decimal = z
  .number()
  .refine((x) => Math.abs(Math.round(x * 100) - x * 100) < 1e-6);
const rate = z.number().min(0).max(1).and(decimal);
const studio = z
  .object({
    order: z.array(id),
    batches: z.array(z.array(id).min(1)),
    fixed: z.array(
      z
        .object({
          id,
          from: date,
          to: date,
          rate: z.number().min(0.01).and(rate),
        })
        .strict(),
    ),
  })
  .strict();
const description = z.string().max(DESCRIPTION_LIMIT).optional();
const kind = z.string().trim().min(1).max(20).optional();
const order = z.number().int().safe().nonnegative().optional();
const owner = z.union([id, z.literal("")]);
const mark = z.object({ id, name, date, color }).strict();
const phaseDeadline = z
  .object({ id, advance: z.number().int().min(0).max(365) })
  .strict()
  .optional();
const skills = z
  .array(
    z
      .object({
        name: z.string().trim().min(1).max(30),
        level: z.number().int().min(1).max(5),
      })
      .strict(),
  )
  .max(20)
  .refine(
    (list) =>
      new Set(list.map((s) => s.name.toLowerCase())).size === list.length,
  )
  .optional();
const predecessor = z
  .object({
    id,
    type: z.enum(["FS", "SS", "FF", "SF"]).optional(),
    gate: z.literal("release").optional(),
    lag: z.number().int().min(0).max(365),
  })
  .strict()
  .refine((e) => !e.gate || !e.type || e.type === "FS" || e.type === "FF");
const revision = z.number().int().safe().positive();
const review = z
  .object({
    original: revision.optional(),
    baseline: revision.optional(),
    actual: date.optional(),
  })
  .strict()
  .refine((r) => !r.original || !r.baseline || r.original <= r.baseline);
const delivery = z
  .object({
    repair: z.number().min(0).max(3000).and(decimal),
    testDays: z.number().int().min(1).max(365),
    unit: z.enum(["work", "calendar"]),
    strategy: z.enum(["parallel", "after", "custom"]),
    profile: z.array(rate).max(MAX_WORKDAYS).optional(),
    releaseBaseline: date.optional(),
    actual: date.optional(),
    repairing: z.boolean().optional(),
    freeDevelopment: date.optional(),
    freeRepair: date.optional(),
  })
  .strict()
  .refine(
    (d) =>
      (d.strategy === "custom"
        ? d.profile !== undefined &&
          d.profile.reduce((sum, n) => sum + Math.round(n * 100), 0) ===
            Math.round(d.repair * 100)
        : !d.profile) &&
      (!d.repairing || !!d.actual),
  );
const role = z.string().trim().min(1).max(30).optional();
const effort = z.number().min(0.01).max(3000).and(decimal);
const overhead = z
  .object({
    id,
    name,
    owner,
    role,
    scope: z.enum(["project", "phase", "custom"]),
    phaseId: id.optional(),
    from: date.optional(),
    to: date.optional(),
    mode: z.enum(["rate", "fixed", "phases"]),
    rate: z.number().min(0.01).and(rate).optional(),
    days: effort.optional(),
    rates: z.record(id, rate).optional(),
  })
  .strict()
  .refine(
    (o) =>
      (o.scope === "phase") === (o.phaseId !== undefined) &&
      (o.scope === "custom") === (o.from !== undefined) &&
      (o.scope === "custom") === (o.to !== undefined) &&
      (o.mode === "rate") === (o.rate !== undefined) &&
      (o.mode === "fixed") === (o.days !== undefined) &&
      (o.mode === "phases") === (o.rates !== undefined) &&
      (o.mode !== "phases" ||
        (o.scope === "project" &&
          Object.values(o.rates ?? {}).some((r) => r > 0))),
  );
const task = z
  .object({
    lineage,
    splitFrom: id.optional(),
    mergedFrom: id.optional(),
    id,
    name,
    owner,
    start: z.union([date, z.literal("")]),
    rate: z.number().min(0.01).and(rate),
    days: z.union([z.literal(0), effort]),
    role,
    mode: z.enum(["event", "wait", "unknown"]).optional(),
    waitDays: z.number().int().min(1).max(MAX_WORKDAYS).optional(),
    waitUnit: z.enum(["work", "calendar"]).optional(),
    description,
    baseline: date.optional(),
    actual: date.optional(),
    delivery: delivery.optional(),
    profile: z.array(rate.nullable()).min(1).max(MAX_WORKDAYS).optional(),
    locked: z.boolean().optional(),
    predecessors: z.array(predecessor).optional(),
    phaseDeadline,
    milestoneId: id.optional(),
    skills,
    kind,
    order,
  })
  .strict()
  .refine(
    (t) =>
      (t.mode ? t.days === 0 && !t.profile : t.days >= 0.01) &&
      (t.mode !== "unknown" || (!t.start && !t.actual)) &&
      (t.mode === "wait") === (t.waitDays !== undefined) &&
      (t.mode === "wait") === (t.waitUnit !== undefined) &&
      (!t.delivery || (!t.mode && t.delivery.repair < t.days)) &&
      duration(t) <= MAX_WORKDAYS,
  );
const person = z
  .object({
    id,
    name,
    role: z.string().max(60),
    color,
    rate,
    windows: z
      .array(z.object({ from: date, to: date, rate }).strict())
      .max(300),
    skills,
  })
  .strict();
const schema = z
  .object({
    people: z.array(person).max(1000),
    calendar: z.record(date, z.boolean()),
    projects: z
      .array(
        z
          .object({
            id,
            name,
            from: date,
            to: date,
            phases: z.array(mark),
            marks: z.array(mark),
            features: z.array(
              z
                .object({
                  id,
                  name,
                  color,
                  description,
                  tasks: z.array(task),
                  lineage,
                  splitFrom: id.optional(),
                  predecessors: z.array(predecessor).optional(),
                  phaseDeadline,
                  milestoneId: id.optional(),
                  parentId: z.union([id, z.literal("")]).optional(),
                  kind,
                  order,
                  owner: owner.optional(),
                  baseline: date.optional(),
                })
                .strict(),
            ),
            rootTasks: z.array(task).optional(),
            studio: studio.optional(),
            dualDefault: z.boolean().optional(),
            review: review.optional(),
            freezeUntil: date.optional(),
            overheads: z.array(overhead).max(500).optional(),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();
export function check(
  test: unknown,
  message: string,
  status = 400,
): asserts test {
  if (!test) throw Object.assign(Error(message), { status });
}
// Check the stored JSON as well as the candidate. An older client can omit
// a field it does not understand from a full replacement or delete it in ops.
export function checkStoredPlan(data: Data) {
  check(
    schema.safeParse(data).success,
    "当前程序无法识别已保存的计划格式，请核对服务端版本和备份",
    409,
  );
}
export function validate(body: unknown, previous?: Data) {
  return validatePlan(body, previous).data;
}

export function validatePlan(body: unknown, previous?: Data) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    check(
      !path.includes("studio"),
      "沉浸排期数据格式无效，请核对优先级、批次和固定投入",
    );
    check(
      !path.includes("skills"),
      "技能最多 20 项，名称 1–30 字且不重复，熟练度为 1–5 的整数",
    );
    check(
      !path.includes("predecessors"),
      "前置项需指定编号、FS / SS / FF / SF 类型和 0–365 个工作日的整数间隔",
    );
    check(
      !path.includes("phaseDeadline"),
      "阶段截止需指定阶段编号，提前工作日须为 0–365 的整数",
    );
    check(
      !path.includes("overheads"),
      "公共投入有误，请核对范围、阶段和投入方式。固定人日须在 0.01 至 3000 之间，按比例投入须在 1% 至 100% 之间",
    );
    check(
      !path.includes("delivery"),
      "请核对双阶段投入。验收周期 1–365 天，修复曲线合计须等于预留，每日最多 1 人日",
    );
    check(
      !path.includes("review"),
      "复盘版本或交付日期无效，请核对基线先后顺序",
    );
    check(!path.includes("freezeUntil"), "冻结截止日无效");
  }
  check(
    parsed.success,
    "数据有误，请检查名称、日期、投入与工作量。普通工作量至少为 0.01 人日，最多保留两位小数。零投入请选择事件、等待或待估算。工期上限为 3600 个工作日。",
  );
  const data = parsed.data;
  try {
    reconcileStudio(previous, data);
  } catch (error) {
    check(false, error instanceof Error ? error.message : "沉浸排期数据无效");
  }
  check(
    new TextEncoder().encode(JSON.stringify(data)).length < 900000,
    "组数据超过 900 KB，请拆分工作组",
  );
  const ids = new Set<string>();
  function unique(id: string) {
    check(!ids.has(id), "编号重复，请重新导入");
    ids.add(id);
  }
  const people = new Set(data.people.map((p) => p.id));
  for (const p of data.people) {
    unique(p.id);
    let end = "";
    for (const w of [...p.windows].sort((a, b) =>
      a.from.localeCompare(b.from),
    )) {
      check(w.from > end && w.to >= w.from, "成员时段重叠或日期无效");
      end = w.to;
    }
  }
  const now = today();
  let total = 0;
  for (const p of data.projects) {
    unique(p.id);
    check(
      p.from <= p.to && diff(p.to, p.from) <= 3653,
      "项目结束日需在开始日之后，跨度不超过 10 年",
    );
    check(
      !p.review?.actual || p.review.actual <= now,
      "项目实际交付不能晚于北京时间今天",
    );
    const dates = new Set<string>();
    for (const s of p.phases) {
      unique(s.id);
      check(
        s.date >= p.from && s.date <= p.to && !dates.has(s.date),
        "阶段起点必须在项目内且不能重叠",
      );
      dates.add(s.date);
    }
    for (const m of p.marks) unique(m.id);
    const phases = new Set(p.phases.map((x) => x.id));
    for (const o of p.overheads ?? []) {
      unique(o.id);
      check(
        !o.owner || people.has(o.owner),
        "公共投入「" + o.name + "」的负责人不在人力池中，请重新指派",
      );
      check(
        (!o.phaseId || phases.has(o.phaseId)) &&
          Object.keys(o.rates ?? {}).every((k) => phases.has(k)),
        "公共投入「" +
          o.name +
          "」关联的阶段不存在，请先调整该项公共投入，再删除阶段",
      );
      if (o.from && o.to)
        check(
          o.from <= o.to && diff(o.to, o.from) <= 3653,
          "公共投入结束日期不得早于开始日期，范围不超过 10 年",
        );
      const item = overheadItem(o, p, data.calendar);
      check(
        o.mode !== "fixed" || item.slots.length,
        "公共投入「" + o.name + "」范围内没有工作日，无法分摊固定人日",
      );
      total += item.timeline.length;
      check(total <= 120000, "单组累计工期过大，请拆分为多个组");
    }
    for (const f of p.features) {
      unique(f.id);
      check(
        !f.owner || people.has(f.owner),
        "汇总节点的负责人不在本组人力池中",
      );
    }
    try {
      indexTree(p);
    } catch (e) {
      check(false, e instanceof Error ? e.message : "项目层级无效");
    }
    for (const f of containers(p)) {
      for (const t of f.tasks) {
        unique(t.id);
        check(
          !t.owner || people.has(t.owner),
          "该成员仍有关联特性，请先重新指派",
        );
        if (t.delivery) {
          const d = t.delivery;
          check(
            !d.freeDevelopment ||
              (d.actual &&
                d.freeDevelopment >= d.actual &&
                d.freeDevelopment <= now),
            "释放开发投入需先确认准出并核对日期",
          );
          check(
            !d.freeRepair ||
              (t.actual && d.freeRepair >= t.actual && d.freeRepair <= now),
            "释放修复投入需先确认完整交付并核对日期",
          );
          check(
            !d.actual || (t.start && d.actual <= now),
            "登记开发准出需先排期，日期不能晚于北京时间今天",
          );
          check(
            !t.actual || (d.actual && t.actual >= d.actual && !d.repairing),
            "完整交付须先准出、结束修复，且不能早于准出日期",
          );
          check(
            !d.releaseBaseline ||
              !t.baseline ||
              d.releaseBaseline <= t.baseline,
            "开发准出基线不能晚于完整交付基线",
          );
        }
        if (t.actual)
          check(
            t.start && t.actual <= now,
            "登记实际完成需先排期，日期不能晚于北京时间今天",
          );
        if (t.start) {
          const plan = schedule(t, data.calendar);
          total += duration(t, data.calendar);
          check(total <= 120000, "单组累计工期过大，请拆分为多个组");
          check(plan.end, "特性无法在 2099 年底前排完");
        }
      }
    }
  }
  try {
    const graph = dependencyGraph(data.projects);
    for (const node of graph.nodes.values()) {
      if (node.value.phaseDeadline) graph.deadlines(node.id, data.calendar);
    }
    return { data, graph };
  } catch (e) {
    check(false, e instanceof Error ? e.message : "依赖关系无效");
  }
}
export function authorize(old: Data, next: Data, me: Member) {
  if (me.manager) return;
  const restricted = (d: Data) => [
    d.people,
    d.calendar,
    d.projects.map((p) => (me.projects.includes(p.id) ? p.id : p)),
  ];
  check(
    me.projects.length && samePlanValue(restricted(old), restricted(next)),
    "当前账号没有该操作的编辑权限",
    403,
  );
}

export function hasPhaseDeadlines(data: Data) {
  return data.projects.some((p) =>
    containers(p).some(
      (f) =>
        f.phaseDeadline !== undefined ||
        f.tasks.some((t) => t.phaseDeadline !== undefined),
    ),
  );
}
export function hasPhaseDependencies(data: Data) {
  const ids = new Set(
    data.projects.flatMap((p) => p.phases.map((phase) => phase.id)),
  );
  return data.projects.some((p) =>
    [...p.features, ...containers(p).flatMap((f) => f.tasks)].some((n) =>
      n.predecessors?.some((e) => ids.has(e.id)),
    ),
  );
}
export function hasDependencyTree(data: Data) {
  return data.projects.some((p) => {
    if (
      p.features.some(
        (f) => f.predecessors !== undefined || f.milestoneId !== undefined,
      )
    )
      return true;
    const tasks = containers(p).flatMap((f) => f.tasks);
    const own = new Set(tasks.map((t) => t.id));
    return tasks.some((t) =>
      t.predecessors?.some((e) => e.type !== undefined || !own.has(e.id)),
    );
  });
}
// Descriptions and per-task delivery fields predate the first tree capability.
// The original six-field task model loses them when replacing a whole record.
export function hasTaskDetails(data: Data) {
  return data.projects.some(
    (p) =>
      p.features.some((f) => f.description !== undefined) ||
      containers(p).some((f) =>
        f.tasks.some(
          (t) =>
            t.description !== undefined ||
            t.baseline !== undefined ||
            t.actual !== undefined ||
            t.profile !== undefined,
        ),
      ),
  );
}
export const taskDetailsUpgrade =
  "计划中已有描述、基线、实际完成或逐日投入，请升级客户端并重新读取后再替换";

export function hasPlanningData(data: Data) {
  return (
    data.people.some((p) => p.skills !== undefined) ||
    data.projects.some(
      (p) =>
        p.freezeUntil !== undefined ||
        p.features.some(
          (f) =>
            f.predecessors !== undefined ||
            f.phaseDeadline !== undefined ||
            f.milestoneId !== undefined,
        ) ||
        containers(p).some((f) =>
          f.tasks.some(
            (t) =>
              t.locked !== undefined ||
              t.predecessors !== undefined ||
              t.phaseDeadline !== undefined ||
              t.milestoneId !== undefined ||
              t.skills !== undefined,
          ),
        ),
    )
  );
}

export function protectSchedule(before: Data, next: Data) {
  const problem = protectionError(before, next);
  if (problem) check(false, problem);
}

export function hasDualDelivery(data: Data) {
  return data.projects.some(
    (p) =>
      p.dualDefault !== undefined ||
      p.review !== undefined ||
      containers(p).some(
        (f) =>
          f.predecessors?.some((e) => e.gate) ||
          f.tasks.some(
            (t) => t.delivery || t.predecessors?.some((e) => e.gate),
          ),
      ),
  );
}
