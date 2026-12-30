import {
  projectBaseline,
  baselineNode,
  withBaseline,
  type BaselineMap,
} from "../domain/baselines.ts";
import {
  analyze,
  projectEffort,
  duration,
  completion,
  deliveryDates,
  releaseDates,
  fmt,
  capacity,
  add,
  diff,
  work,
  validDate,
  key,
  type Data,
  type Model,
  type Task,
} from "../domain/plan.ts";
import { indexTree } from "../domain/tree.ts";
import { check, taskDetailsUpgrade } from "./validate.ts";

function optionalField(path: string[], key: string) {
  if (path[0] === "people" && path.length === 3) return key === "skills";
  if (path[0] !== "projects") return false;
  if (path.length === 3)
    return [
      "rootTasks",
      "overheads",
      "studio",
      "freezeUntil",
      "dualDefault",
      "review",
    ].includes(key);
  if (path[2] === "overheads" && path.length === 5)
    return ["role", "phaseId", "from", "to", "rate", "days", "rates"].includes(
      key,
    );
  const feature = path[2] === "features";
  if (feature && path.length === 5)
    return [
      "description",
      "kind",
      "order",
      "owner",
      "baseline",
      "parentId",
      "predecessors",
      "phaseDeadline",
      "milestoneId",
    ].includes(key);
  const task =
    (feature && path[4] === "tasks" && path.length === 7) ||
    (path[2] === "rootTasks" && path.length === 5);
  return (
    task &&
    [
      "delivery",
      "mode",
      "role",
      "waitDays",
      "waitUnit",
      "profile",
      "baseline",
      "actual",
      "description",
      "kind",
      "order",
      "skills",
      "locked",
      "predecessors",
      "phaseDeadline",
      "milestoneId",
    ].includes(key)
  );
}
export function batch(data: Data, ops: unknown, protectDetails = false) {
  check(
    Array.isArray(ops) && ops.length > 0 && ops.length <= 500,
    "批次需含 1–500 项修改",
  );
  const result = structuredClone(data);
  for (const op of ops) {
    check(
      op && typeof op === "object" && "path" in op && "op" in op,
      "非法路径",
    );
    const parts = op.path;
    check(
      Array.isArray(parts) &&
        parts.length &&
        parts.length < 12 &&
        parts.every(
          (k) =>
            typeof k === "string" &&
            !["__proto__", "prototype", "constructor"].includes(k),
        ),
      "非法路径",
    );
    let obj: unknown = result;
    for (let j = 0; j < parts.length; j++) {
      const k = parts[j],
        arr = Array.isArray(obj) ? obj : null;
      check(obj && typeof obj === "object", "路径不存在");
      const idx = arr ? arr.findIndex((x) => x?.id === k) : k;
      const found = arr ? Number(idx) >= 0 : Object.hasOwn(obj, k);
      if (j !== parts.length - 1) {
        check(found, "找不到 " + k);
        obj = Reflect.get(obj, idx);
        continue;
      }
      // Keep legacy field edits (including explicit profile changes) working.
      // Replacing/removing a complete node or collection can drop unknown fields.
      if (
        protectDetails &&
        found &&
        parts[0] === "projects" &&
        (op.op === "set" || op.op === "remove") &&
        ["projects", "features", "tasks", "rootTasks"].includes(
          arr ? parts[j - 1] : k,
        )
      )
        check(false, taskDetailsUpgrade, 409);
      if (op.op === "append") {
        if (
          !found &&
          parts.length === 3 &&
          parts[0] === "projects" &&
          (k === "rootTasks" || k === "overheads")
        )
          Reflect.set(obj, idx, []);
        const list = Reflect.get(obj, idx);
        check(Array.isArray(list), "目标并非列表");
        check("value" in op && op.value !== undefined, "请提供追加的对象");
        // Later operations can edit descendants of this value. Keep the request reusable.
        list.push(structuredClone(op.value));
      } else if (op.op === "remove") {
        check(found, "找不到 " + k);
        if (arr) arr.splice(Number(idx), 1);
        else Reflect.deleteProperty(obj, idx);
      } else if (op.op === "set") {
        check(
          found || obj === result.calendar || optionalField(parts, k),
          "找不到 " + k,
        );
        check("value" in op && op.value !== undefined, "请提供要设置的值");
        Reflect.set(obj, idx, structuredClone(op.value));
      } else check(false, "未知操作");
    }
  }
  return result;
}
type Filters = Record<string, unknown>;

function conflictsFor(m: Model, b: Filters) {
  return m.conflicts
    .filter(
      (c) =>
        (!b.owner || c.person.id === b.owner) &&
        (!b.project || c.items.some((e) => e.item.project.id === b.project)),
    )
    .map((c) => ({
      day: c.day,
      person: c.person.name,
      limit: c.limit,
      used: c.used,
      tasks: c.items.map((x) => [x.item.project.id, x.item.task.id, x.load]),
    }));
}

export function conflictReport(data: Data) {
  return conflictsFor(analyze(data), {});
}

export function report(data: Data, b: Filters, baselines?: BaselineMap) {
  const m = analyze(data);
  const groups = data.projects.filter((p) => !b.project || p.id === b.project);
  const conflicts = conflictsFor(m, b);
  const projects = groups.map((p) => {
    const totals = new Map<string, number>();
    const { byId } = indexTree(p);
    const base = projectBaseline({ baselines }, p);
    const calendar = base?.calendar ?? data.calendar;
    function taskReport(task: Task) {
      const item = withBaseline(m.items.get(task.id)!, base);
      const { start, end, slots, timeline } = item;

      return {
        ...item.task,
        baselineRelation: baselineNode(base, task.id)?.relation,
        kind: byId.get(task.id)!.kind,
        ...deliveryDates([item], calendar),
        start,
        end,
        workdays: slots.length,
        span: task.mode && start ? duration(task) : timeline.length,
        ...(task.profile || task.delivery ? { timeline } : {}),
        ...(task.delivery
          ? {
              release: item.release,
              repairSlots: item.repairSlots,
              releaseDelta: releaseDates([item], calendar).delta,
            }
          : {}),
      };
    }
    const items = [...m.items.values()].filter((i) => i.project === p);
    for (const item of items)
      if (item.task.owner && item.end)
        totals.set(
          item.task.owner,
          (totals.get(item.task.owner) ?? 0) + item.task.days,
        );
    return {
      id: p.id,
      demand: projectEffort(items),
      overheads: p.overheads?.map((o) => {
        const item = m.items.get(o.id)!;
        return {
          ...o,
          start: item.start,
          end: item.end,
          days: item.task.days,
          timeline: item.timeline,
        };
      }),
      name: p.name,
      freezeUntil: p.freezeUntil,
      review: p.review,
      dualDefault: p.dualDefault,
      features: p.features.map((f) => {
        const node = byId.get(f.id)!;
        const items = node.leaves.map((t) => m.items.get(t.id)!);
        return {
          ...f,
          kind: node.kind,
          end: completion(items),
          ...deliveryDates(
            items,
            calendar,
            baselineNode(base, f.id)?.due ?? "",
          ),
          tasks: f.tasks.map(taskReport),
        };
      }),
      rootTasks: p.rootTasks?.map(taskReport),
      effort: data.people
        .map((person) => {
          const days = fmt(totals.get(person.id) ?? 0);
          return {
            id: person.id,
            name: person.name,
            days,
            months: fmt(days, true),
          };
        })
        .filter((x) => x.days),
    };
  });
  const loads: [string, string, number, number][] = [];
  if (b.from || b.to) {
    check(
      typeof b.from === "string" &&
        typeof b.to === "string" &&
        validDate(b.from) &&
        validDate(b.to) &&
        diff(b.to, b.from) >= 0 &&
        diff(b.to, b.from) <= 365,
      "负荷查询时间范围应在一年内",
    );
    for (const p of data.people.filter((x) => !b.owner || x.id === b.owner))
      for (let day = b.from; day <= b.to; day = add(day, 1))
        if (work(day, data.calendar))
          loads.push([
            p.id,
            day,
            capacity(p, day),
            m.cells.get(key(p.id, day))?.used || 0,
          ]);
  }
  return { projects, conflicts, loads };
}
