import {
  analyze,
  completion,
  fmt,
  capacity,
  add,
  diff,
  work,
  validDate,
  key,
  type Data,
} from "../domain/plan.ts";
import { check } from "./validate.ts";
export function batch(data: Data, ops: any[]) {
  check(
    Array.isArray(ops) && ops.length > 0 && ops.length <= 500,
    "批次需含 1–500 项修改",
  );
  const result = structuredClone(data);
  for (const op of ops) {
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
    let obj: any = result;
    for (let j = 0; j < parts.length; j++) {
      const k = parts[j],
        arr = Array.isArray(obj);
      check(obj && typeof obj === "object", "路径不存在");
      const idx = arr ? obj.findIndex((x: any) => x.id === k) : k;
      const found = arr ? idx >= 0 : Object.hasOwn(obj, k);
      if (j !== parts.length - 1) {
        check(found, "找不到 " + k);
        obj = obj[idx];
        continue;
      }
      if (op.op === "append") {
        check(found && Array.isArray(obj[idx]), "目标并非列表");
        obj[idx].push(op.value);
      } else if (op.op === "remove") {
        check(found, "找不到 " + k);
        if (arr) obj.splice(idx, 1);
        else delete obj[idx];
      } else if (op.op === "set") {
        check(found || obj === result.calendar, "找不到 " + k);
        obj[idx] = op.value;
      } else check(false, "未知操作");
    }
  }
  return result;
}
export function report(data: Data, b: any) {
  const m = analyze(data);
  const groups = data.projects.filter((p) => !b.project || p.id === b.project);
  const conflicts = m.conflicts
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
  const projects = groups.map((p) => ({
    id: p.id,
    name: p.name,
    features: p.features.map((f) => {
      const items = f.tasks.map((t) => m.items.get(t.id)!);
      return {
        id: f.id,
        name: f.name,
        end: completion(items),
        tasks: items.map(({ task, start, end, slots }) => ({
          ...task,
          start,
          end,
          workdays: slots.length,
        })),
      };
    }),
    effort: data.people
      .map((person) => {
        const days = fmt(
          [...m.items.values()]
            .filter(
              (i) => i.project === p && i.task.owner === person.id && i.start,
            )
            .reduce((n, i) => n + i.task.days, 0),
        );
        return {
          id: person.id,
          name: person.name,
          days,
          months: fmt(days, true),
        };
      })
      .filter((x) => x.days),
  }));
  const loads: any[] = [];
  if (b.from || b.to) {
    check(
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
